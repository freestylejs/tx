import fs from 'node:fs/promises'
import path from 'node:path'
import type { ModuleLinks } from '@tailwind-x/compiler'
import { ModuleAnalyzer } from '@tailwind-x/frontend'
import {
    compareUtf8,
    isBlocking,
    type ReadEntry,
    sha256,
    type TailwindHost,
    type TxConfig,
    type TxDiagnostic,
    TxError,
} from '@tailwind-x/model'
import { FileReadSetCheck } from '@tailwind-x/tailwind'
import { EntryFiles } from '../pipeline/entry_files.ts'
import { ProjectConfig } from '../config/project_config.ts'
import {
    EntryPipeline,
    type EntryRevision,
    type EntrySpec,
} from '../pipeline/entry_pipeline.ts'
import { FileOverlay } from '../pipeline/file_identity.ts'
import { asDiagnosticError, isNotLoaded } from '../pipeline/host_errors.ts'
import { ModuleGraph } from '../pipeline/module_graph.ts'
import { StageClock } from '../pipeline/stage_clock.ts'
import { TypesRun, typesInput } from '../pipeline/types_run.ts'
import type { ResolverClient } from '../resolver/index.ts'
import type { KnowledgeStore } from '../store/knowledge_store.ts'
import { TypesStage } from '../types/types_stage.ts'
import { differs, InputWitness } from './input_witness.ts'

/** What a proposal is computed over: the committed revision and what `apply` of the same batch would keep. */
export interface ProposalBase {
    /** The committed revision's entries, by id. */
    readonly committed: ReadonlyMap<string, EntryRevision>
    readonly specs: readonly EntrySpec[]
    /** The revision `apply` of the batch keeps for an entry (the run ledger), `null` when the entry runs. */
    readonly kept: (entryId: string) => EntryRevision | null
}

/** A proposal run's result, before the session API shapes it (session reference C3). */
export type ProposalOutcome =
    | {
          readonly kind: 'built'
          readonly entries: ReadonlyMap<string, EntryRevision>
          /** Every entry's diagnostics, in entry order: none blocks. */
          readonly diagnostics: readonly TxDiagnostic[]
          /** The `.tx/` files `apply` would leave, absolute path → content. */
          readonly generated: ReadonlyMap<string, string>
      }
    | { readonly kind: 'failed'; readonly diagnostics: readonly TxDiagnostic[] }
    /** An input C4 validates changed during the run. */
    | { readonly kind: 'moved' }

export interface ProposalEngineInput {
    readonly root: string
    readonly configFile: string
    readonly config: TxConfig
    readonly resolver: ResolverClient
    /** The session's store in peek mode: hits are read, nothing is touched or written (session reference D). */
    readonly store: KnowledgeStore
    /** Spawns the proposal host on the first proposal; it is kept for later ones. */
    readonly spawnHost: () => TailwindHost
    readonly now?: () => number
    /** Test-only: runs between the build and the checks, as an input moving during the run (C6.3). */
    readonly faults?: ProposalFaults
}

export interface ProposalFaults {
    readonly afterBuild?: () => Promise<void>
}

/**
 * Computes proposals (session reference C) on a user-code host of their own, so the committed session's
 * host, its retained compiler and its loaded state are untouched. Each proposal reads the batch's bytes through an
 * overlay on a fresh module graph, peeks the store, runs only the entries `apply` would run and renders the types
 * nowhere. Before a result is returned, every input C4 lists is observed again: a change makes the result `moved`.
 */
export class ProposalEngine {
    readonly #input: ProposalEngineInput
    /** The proposal's own analyzer: the committed session's memo never holds a proposal's bytes. */
    readonly #analyzer = new ModuleAnalyzer()
    readonly #types: TypesStage
    #host: TailwindHost | null = null

    constructor(input: ProposalEngineInput) {
        this.#input = input
        this.#types = new TypesStage({
            root: input.root,
            config: input.config,
            store: input.store,
        })
    }

    async run(
        given: ProposalBase,
        overlay: ReadonlyMap<string, string>
    ): Promise<ProposalOutcome> {
        const base = decidedOnce(given)
        const { root } = this.#input
        this.#host ??= this.#input.spawnHost()
        const host = this.#host
        const clock = new StageClock(this.#input.now)
        const pipeline = new EntryPipeline(
            root,
            host,
            new ModuleGraph(this.#analyzer, this.#input.resolver),
            this.#input.store,
            overlay,
            ProjectConfig.of(root, this.#input.configFile, this.#input.config)
                .entries()
                .map(
                    (spec) =>
                        base.specs.find((current) => current.id === spec.id) ??
                        spec
                )
        )
        const run = base.specs.filter((spec) => base.kept(spec.id) === null)
        const witness = await InputWitness.of(
            this.#witnessed(base, run, overlay)
        )
        const identities = await canonicalPaths([...overlay.keys()])
        const reads = new Map<string, readonly ReadEntry[] | null>()
        const outcome = await this.#build(base, pipeline, clock, reads)
        await this.#input.faults?.afterBuild?.()
        if (
            (await witness.moved()) ||
            (await canonicalPaths([...overlay.keys()])) !== identities ||
            (overlay instanceof FileOverlay && overlay.moved())
        )
            return { kind: 'moved' }
        if (outcome.kind !== 'built') return outcome
        for (const spec of run) {
            const revision = outcome.entries.get(spec.id)!
            const recorded = reads.get(spec.id) ?? null
            if (await this.#recordedMoved(host, revision, overlay, recorded))
                return { kind: 'moved' }
        }
        return outcome
    }

    async dispose(): Promise<void> {
        await this.#host?.dispose()
        this.#host = null
    }

    /**
     * Every entry `apply` would run, then the types; a blocking diagnostic or a diagnostic error fails the proposal.
     * `reads` gets each run entry's state reads right after its run (`stateReads`: its load's, variables included, and
     * everything its compile read since), as the session records a committed run's.
     */
    async #build(
        base: ProposalBase,
        pipeline: EntryPipeline,
        clock: StageClock,
        reads: Map<string, readonly ReadEntry[] | null>
    ): Promise<ProposalOutcome> {
        const entries = new Map<string, EntryRevision>()
        const diagnostics: TxDiagnostic[] = []
        try {
            for (const spec of base.specs) {
                const kept = base.kept(spec.id)
                const revision =
                    kept ?? (await pipeline.runReloading(spec, clock))
                if (kept === null)
                    reads.set(spec.id, await stateReadsOf(pipeline))
                entries.set(spec.id, revision)
                diagnostics.push(...revision.diagnostics)
            }
            const blocking = diagnostics.filter(isBlocking)
            if (blocking.length > 0)
                return { kind: 'failed', diagnostics: blocking }
            const layers = await new TypesRun(this.#types, pipeline).layers(
                base.specs,
                async (spec) => {
                    const entry = entries.get(spec.id)!
                    return typesInput({
                        ...entry,
                        packageTokens: entry.linked.tokens,
                    })
                },
                clock
            )
            const files = await this.#types.files(layers)
            const generated = new Map(
                [...files].map(([file, text]) => [
                    path.resolve(this.#input.root, file),
                    text,
                ])
            )
            return { kind: 'built', entries, diagnostics, generated }
        } catch (error) {
            const reported = asDiagnosticError(error)
            if (!(reported instanceof TxError)) throw reported
            return { kind: 'failed', diagnostics: reported.diagnostics }
        }
    }

    /**
     * What C4 observes before and after the run, whatever its outcome: the config file, the project manifest, and
     * every input of the committed revision of each entry that runs, except the overlaid files.
     */
    #witnessed(
        base: ProposalBase,
        run: readonly EntrySpec[],
        overlay: ReadonlyMap<string, string>
    ): string[] {
        const files = [
            this.#input.configFile,
            path.join(this.#input.root, 'package.json'),
        ]
        for (const spec of run)
            for (const file of base.committed.get(spec.id)?.inputs ?? [])
                if (!overlay.has(file)) files.push(file)
        return files
    }

    /**
     * Whether what a built entry recorded is no longer so (C4, the last two rows): a module text whose file now has
     * other bytes; any read of its state through the end of its compile that no longer holds (a file's bytes, a
     * relative import's binding, a listing, a probe, a variable against this process's environment, which a fresh host
     * gets), or reads the host could not vouch for (`null`: its child was replaced since); an entry file list that
     * differs, or an import that resolves elsewhere on a fresh resolution.
     */
    async #recordedMoved(
        host: TailwindHost,
        revision: EntryRevision,
        overlay: ReadonlyMap<string, string>,
        reads: readonly ReadEntry[] | null
    ): Promise<boolean> {
        if (reads === null) return true
        const expected = new Map<string, string | null>()
        for (const [file, text] of revision.texts)
            if (!overlay.has(file)) expected.set(file, sha256(text))
        if (await differs(expected)) return true
        const disk = reads.filter(
            (read) =>
                read.kind === 'env' ||
                !overlay.has(path.resolve(this.#input.root, read.path))
        )
        if (
            new FileReadSetCheck(process.env, { everyRead: true }).firstChanged(
                this.#input.root,
                { entries: disk, digest: '' }
            ) !== null
        )
            return true
        const listed = await new EntryFiles(
            this.#input.root,
            host,
            overlay
        ).list(revision.spec, revision.sources)
        const recorded = [...revision.routing.files].sort(compareUtf8)
        if (listed.join('\u0000') !== recorded.join('\u0000')) return true
        const fresh = await new ModuleGraph(
            this.#analyzer,
            this.#input.resolver
        ).link(revision.routing.modules)
        return !sameLinks(fresh.paths, revision.routing.paths)
    }
}

/** Each overlaid path's canonical identity, joined: a path that no longer resolves to itself moves the proposal. */
async function canonicalPaths(files: readonly string[]): Promise<string> {
    const resolved = await Promise.all(
        files.map((file) => fs.realpath(file).catch(() => '\u0000missing'))
    )
    return resolved.join('\u0000')
}

function sameLinks(left: ModuleLinks, right: ModuleLinks): boolean {
    if (left.size !== right.size) return false
    for (const [file, own] of left) {
        const other = right.get(file)
        if (other === undefined || other.size !== own.size) return false
        for (const [specifier, target] of own)
            if (other.get(specifier) !== target) return false
    }
    return true
}

/**
 * `base` with each entry's keep decided once: the run ledger reads the disk, so the entries the run witnesses and
 * settles must be the ones it built, whatever changes on disk in between.
 */
function decidedOnce(base: ProposalBase): ProposalBase {
    const kept = new Map(
        base.specs.map((spec) => [spec.id, base.kept(spec.id)] as const)
    )
    return { ...base, kept: (id) => kept.get(id) ?? null }
}

/** The run entry's state reads (`stateReads`), or `null` when its child was replaced since and none can vouch. */
async function stateReadsOf(
    pipeline: EntryPipeline
): Promise<readonly ReadEntry[] | null> {
    try {
        return (await pipeline.stateReads()).result.entries
    } catch (error) {
        if (isNotLoaded(error)) return null
        throw error
    }
}
