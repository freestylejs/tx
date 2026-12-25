import type { ReadEntry, SourceEntry } from '@tailwind-x/model'
import { HostRequestError } from '@tailwind-x/tailwind'
import type { TxWatchPlan } from '../api/contracts.ts'
import { type EntryWatchInputs, watchPlanOf } from '../api/snapshot.ts'
import { awaitedFilesOf } from '../packages/package_locator.ts'
import type { EntryPackageUse } from '../packages/entry_packages.ts'
import type { CommittedReads } from '../queries/committed_reads.ts'
import type { ObservedResolutionRead } from './module_graph.ts'
import type { EntryPipeline } from './entry_pipeline.ts'
import type { EntryRevision, EntrySpec } from './entry_revision.ts'
import type { StageClock } from './stage_clock.ts'

/** Evidence gathered as an entry runs, including the prefix of a run that throws. References are collected
 * without projecting a second set of paths on successful runs: the returned revision already owns those. */
export class EntryAttempt {
    readonly #spec: EntrySpec
    readonly #files: Iterable<string>[] = []
    readonly #metadata: (readonly ObservedResolutionRead[])[] = []
    readonly #reads: (readonly ReadEntry[])[] = []
    #sources: readonly SourceEntry[] = []
    #packages: EntryPackageUse | null = null

    constructor(spec: EntrySpec) {
        this.#spec = spec
    }

    files(files: Iterable<string>): void {
        this.#files.push(files)
    }

    resolved(reads: readonly ObservedResolutionRead[]): void {
        this.#metadata.push(reads)
    }

    loaded(reads: readonly ReadEntry[], sources: readonly SourceEntry[]): void {
        this.#reads.push(reads)
        this.#sources = sources
    }

    packages(packages: EntryPackageUse): void {
        this.#packages = packages
    }

    /** Only a state actually loaded for this attempt can contribute subsequent host reads. */
    async failed(
        error: unknown,
        pipeline: EntryPipeline
    ): Promise<EntryWatchInputs> {
        if (this.#reads.length > 0) {
            const late = await pipeline.stateReads().catch(() => null)
            if (late !== null) this.#reads.push(late.result.entries)
        }
        const recovery =
            error instanceof HostRequestError
                ? (error.failure.recoveryFiles ?? [])
                : []
        const awaited = awaitedFilesOf(error)?.files ?? []
        const packages = this.#packages
        return {
            spec: this.#spec,
            inputs: new Set([
                ...this.#files.flatMap((files) => [...files]),
                ...this.#metadata.flatMap((reads) =>
                    reads.flatMap((read) => read.names)
                ),
                ...recovery,
                ...awaited,
                ...(packages?.files ?? []),
            ]),
            reads: this.#reads.flat(),
            sources: this.#sources,
            linked: {
                files: packages?.files ?? [],
                packages:
                    packages?.packages.map(({ indexFile }) => ({
                        index: indexFile,
                    })) ?? [],
            },
        }
    }
}

type Attempt =
    | { readonly revision: EntryRevision; readonly inputs: EntryWatchInputs }
    | { readonly revision: null; readonly inputs: EntryWatchInputs }

/** Live watch inputs: committed entries plus each entry's latest uncommitted real attempt.
 * Queries may use the pipeline, but never replace this evidence. */
export class AttemptedInputs {
    readonly #pipeline: EntryPipeline
    readonly #reads: CommittedReads
    readonly #attempts = new Map<string, Attempt>()

    constructor(pipeline: EntryPipeline, reads: CommittedReads) {
        this.#pipeline = pipeline
        this.#reads = reads
    }

    failed(entry: string): boolean {
        return this.#attempts.get(entry)?.revision === null
    }

    async run(
        spec: EntrySpec,
        clock: StageClock,
        remember: boolean
    ): Promise<EntryRevision> {
        const attempt = remember ? new EntryAttempt(spec) : undefined
        try {
            const revision = await this.#pipeline.runReloading(
                spec,
                clock,
                attempt
            )
            await this.#reads.record(revision)
            if (attempt !== undefined)
                this.#attempts.set(spec.id, { revision, inputs: revision })
            return revision
        } catch (error) {
            if (attempt !== undefined)
                this.#attempts.set(spec.id, {
                    revision: null,
                    inputs: await attempt.failed(error, this.#pipeline),
                })
            throw error
        }
    }

    committed(entries: ReadonlyMap<string, EntryRevision>): void {
        for (const [id, revision] of entries)
            if (this.#attempts.get(id)?.revision === revision)
                this.#attempts.delete(id)
    }

    plan(
        root: string,
        configFile: string,
        committed: ReadonlyMap<string, EntryRevision>,
        specs: readonly EntrySpec[]
    ): TxWatchPlan {
        const inputs: EntryWatchInputs[] = []
        const add = (revision: EntryRevision) => {
            inputs.push({
                ...revision,
                reads: this.#reads.watchReads(revision),
            })
        }
        for (const revision of committed.values()) add(revision)
        for (const [id, attempt] of this.#attempts) {
            if (attempt.revision === null) inputs.push(attempt.inputs)
            else if (attempt.revision !== committed.get(id))
                add(attempt.revision)
        }
        return watchPlanOf(root, configFile, inputs, [], specs, 'repair')
    }
}
