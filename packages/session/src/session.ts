import path from 'node:path'
import {
    type TailwindHost,
    type TxDiagnostic,
    TxError,
} from '@tailwind-x/model'
import {
    type FormerOutputs,
    OutputOwnership,
} from './commit/output_ownership.ts'
import type { CommitResult } from './commit/output_transaction.ts'
import type { ProjectConfig } from './config/project_config.ts'
import type {
    PreparedTypes,
    Revision,
    SessionOptions,
} from './session_options.ts'
import type { EntryRevision } from './pipeline/entry_pipeline.ts'
import { asDiagnosticError } from './pipeline/host_errors.ts'
import type { FileChange } from './pipeline/run_ledger.ts'
import type { StageTiming } from './pipeline/stage_clock.ts'
import { type Superseded, SupersededWork } from './pipeline/superseded.ts'
import { SessionQueue } from './session_queue.ts'
import type { ResolverClient } from './resolver/index.ts'
import type {
    TxCandidateKind,
    TxCandidateResults,
    TxCatalogueAnswer,
    TxWatchPlan,
} from './api/contracts.ts'
import type { ProposalOutcome } from './proposal/proposal_engine.ts'
import type {
    PackageIdentity,
    PackageSource,
} from './packages/package_source.ts'
import type { ClassExplanation } from './queries/class_explain.ts'
import { Inspection } from './queries/inspection.ts'
import type { ProjectEnvironment } from './queries/project_environment.ts'
import { type TypesRun, typesInput } from './pipeline/types_run.ts'
import type { KnowledgeStore } from './store/knowledge_store.ts'
import type { ResidualModule } from './transform/residual.ts'
import { committedResidual } from './queries/committed_module.ts'
import type { TypesResult } from './types/types_stage.ts'
import { RevisionOutputs, revisionTypes } from './api/revision_outputs.ts'
import { ownedDiagnostics } from './queries/rejected_owners.ts'
import { CommittedReads } from './queries/committed_reads.ts'
import { SessionParts } from './session_parts.ts'
import { EntryRuns } from './session_runs.ts'
import { type StartedInput, startSessionInput } from './session_start.ts'

export type { FileChange, PreparedTypes, Revision, SessionOptions }

/**
 * The revision owner (architecture §5 `session`): one pipeline that a CLI build and
 * a host's dev session share. It never runs foreign code; Tailwind, plugins
 * and the config run in the user-code host, resolution in the resolver child.
 */
export class Session {
    readonly root: string
    readonly config: ProjectConfig
    readonly store: KnowledgeStore
    readonly #host: TailwindHost
    readonly #resolver: ResolverClient
    readonly #parts: SessionParts
    /** Mutations run one after another (architecture §9 D7). */
    readonly #queue = new SessionQueue()
    readonly #startStages: readonly StageTiming[]
    #committed: Revision | null = null
    #rejected: Revision | null = null
    readonly #outputs: RevisionOutputs
    readonly #reads: CommittedReads
    readonly #runs: EntryRuns
    #disposed = false

    private constructor(input: StartedInput) {
        this.root = input.root
        this.config = input.config
        this.store = input.store
        this.#host = input.host
        this.#resolver = input.resolver
        this.#startStages = input.startStages
        this.#parts = new SessionParts(input, (work) => this.#queue.run(work))
        this.#reads = new CommittedReads(input.host, input.root)
        this.#runs = new EntryRuns(input, this.#parts, this.#reads)
        this.#outputs = new RevisionOutputs({
            root: input.root,
            css: input.options.css ?? 'written',
            ownership: new OutputOwnership(
                input.root,
                this.generatedRoot,
                input.config
            ),
            faults: input.options.commitFaults,
            types: this.#parts.types,
            typesRun: this.#parts.typesRun,
        })
    }

    /** Spawns both children and evaluates the config, in parallel with the code-version digest (`startSessionInput`). */
    static async start(options: SessionOptions = {}): Promise<Session> {
        return new Session(await startSessionInput(options))
    }

    /** The generated root (`typegen.output`), absolute. */
    get generatedRoot(): string {
        return path.resolve(
            this.root,
            this.config.config.typegen?.output ?? '.tx'
        )
    }

    /** Candidate queries over the committed state (session reference F). */
    candidates<K extends TxCandidateKind>(
        entryId: string,
        kinds: readonly K[],
        candidates: readonly string[]
    ): Promise<Readonly<{ [P in K]: readonly TxCandidateResults[P][] }>> {
        return this.#queryEntry(entryId, (e) =>
            this.#parts.candidates.answer(
                e.spec,
                this.#reads.state(e),
                kinds,
                candidates
            )
        )
    }
    catalogue(
        entryId: string
    ): Promise<Pick<TxCatalogueAnswer, 'classes' | 'variants'>> {
        return this.#queryEntry(entryId, (entry) =>
            this.#parts.candidates.catalogue(
                entry.spec,
                this.#reads.state(entry)
            )
        )
    }

    /** The entry's CSS when only `modules` ship; commits nothing (`ReachableCss`). */
    reachableCss(entryId: string, modules: readonly string[]): Promise<string> {
        return this.#queryEntry(entryId, (entry) =>
            this.#parts.reachable.css(entry.spec, entry, modules)
        )
    }
    #queryEntry<T>(
        entryId: string,
        work: (entry: EntryRevision) => Promise<T>
    ): Promise<T> {
        return this.#parts.queryEntry(() => this.#committedEntry(entryId), work)
    }

    /** A committed entry, ready for `tx package`, queued after earlier work. */
    packageSource(
        entryId: string,
        identity: PackageIdentity
    ): Promise<PackageSource> {
        const entry = this.#committedEntry(entryId)
        return this.#queue.run(() =>
            this.#parts.packages.of(entry.spec, entry, identity)
        )
    }

    /** Why each class is or is not in each entry's committed CSS (`tx check --explain`), queued after earlier work. */
    explain(candidates: readonly string[]): Promise<ClassExplanation[]> {
        this.#assertLive()
        if (this.#committed === null)
            throw new TxError(
                'TX0001',
                'there is no committed revision to explain'
            )
        return this.#queue.run(() =>
            this.#parts.queryStore.peek(() => {
                this.#assertLive()
                return this.#parts.explainer.explain(
                    [...this.#committed!.entries.values()].map((revision) => ({
                        spec: revision.spec,
                        revision,
                    })),
                    candidates
                )
            })
        )
    }

    #committedEntry(entryId: string): EntryRevision {
        this.#assertLive()
        return this.#parts.committedEntry(entryId, this.#committed)
    }

    /** Diagnostics of a non-committing disk build, optionally filtered to entries that read `files`. */
    diagnose(files?: ReadonlySet<string>): Promise<readonly TxDiagnostic[]> {
        return this.#queue.run(() =>
            this.#parts.queryStore.peek(async () => {
                try {
                    const built = await this.#build(false, false)
                    return ownedDiagnostics(built.diagnostics, files, [
                        this.#committed,
                        built,
                    ])
                } catch (error) {
                    if (!(error instanceof TxError)) throw error
                    return ownedDiagnostics(error.diagnostics, files, [
                        this.#committed,
                    ])
                }
            })
        )
    }

    /** Tailwind, Oxide and supported host packages (`tx doctor`); loads no state and commits nothing. */
    environment(): Promise<ProjectEnvironment> {
        this.#assertLive()
        return this.#queue.run(() => this.#parts.environment.environment())
    }

    /** Configured, committed and latest attempted inputs, including those that could repair a rejection. */
    watchPlan(): TxWatchPlan {
        return this.#runs.watchPlan(this.#committed)
    }

    /**
     * Each entry of the committed revision and the packages it links, `[]` when it links none: what
     * decides whether a host replaces a library's precompiled CSS. Empty before the first commit.
     */
    linkedPackages(): ReadonlyMap<string, EntryRevision['linked']['packages']> {
        return new Map(
            [...(this.#committed?.entries ?? [])].map(([id, entry]) => [
                id,
                entry.linked.packages,
            ])
        )
    }

    /** The last committed revision, or `null` before the first commit. */
    get current(): Revision | null {
        return this.#committed
    }

    /** The revision the last apply built and could not commit, until a commit: what owns a module before the first. */
    get rejected(): Revision | null {
        return this.#rejected
    }

    /**
     * Computes a revision of the project as it is on disk; commits nothing. `typesAhead`: the caller renders this
     * revision's types next (`publish`, `renderTypes`; the one-shot runs). Each entry's catalogue layer is then read or
     * rendered right after the entry runs, while the host holds its state, and that render takes it (architecture §8).
     */
    build(options: { readonly typesAhead?: boolean } = {}): Promise<Revision> {
        return this.#queue.run(() =>
            this.#build(false, true, options.typesAhead === true)
        )
    }

    /**
     * `tx inspect`, `inspect-token` and `inspect-theme`: a build of the project as it is on disk, queued
     * after earlier work, answered by name. A query: it commits nothing, writes no store record and leaves the run
     * ledger as it was.
     */
    inspection(): Promise<Inspection> {
        return this.#queue.run(() =>
            this.#parts.queryStore.peek(
                async () =>
                    new Inspection(
                        this.root,
                        (await this.#build(false, false)).entries
                    )
            )
        )
    }

    /**
     * Runs every entry, or with `keep`, every entry but those whose last run no file event since concerns (`RunLedger`):
     * they keep that run's revision and run no stage.
     */
    async #build(
        keep: boolean,
        remember = true,
        typesAhead = false
    ): Promise<Revision> {
        this.#assertLive()
        const built = await this.#runs.build(keep, remember, typesAhead)
        const first = this.#committed === null ? this.#startStages : []
        return {
            ...built,
            stages: [...first, ...built.stages],
            wallMs:
                built.wallMs + first.reduce((sum, stage) => sum + stage.ms, 0),
        }
    }

    /** Publishes a revision: every entry's CSS output, atomically; one with a blocking diagnostic, nothing (architecture §9 D5). */
    async commit(revision: Revision): Promise<CommitResult> {
        this.#assertLive()
        const result = await this.#outputs.commit(revision)
        this.#committed = revision
        this.#runs.committed(revision.entries)
        this.#rejected = null
        return result
    }

    /**
     * One-shot publication (`tx build`, `buildProjectOnce`; architecture §8, §9 D6), queued after earlier work: the CSS outputs
     * and the `.tx/` types in one output transaction (`RevisionOutputs.publish`); a dev host renders types after a commit.
     * A run that can still fail after it (`tx package`) keeps the former outputs, and removes them when it is done.
     */
    publish(
        revision: Revision,
        former: FormerOutputs = 'remove'
    ): Promise<TypesResult> {
        return this.#queue.run(async () => {
            this.#assertLive()
            try {
                const types = await this.#outputs.publish(
                    revision,
                    this.#runs.clock(),
                    former
                )
                this.#committed = revision
                this.#runs.committed(revision.entries)
                this.#rejected = null
                return types
            } catch (error) {
                return this.#failed(error)
            }
        })
    }

    /** Removes the former CSS outputs that `publish(revision, 'keep')` left. */
    removeFormerOutputs(revision: Revision): Promise<CommitResult> {
        return this.#queue.run(() => {
            this.#assertLive()
            return this.#outputs.removeFormer(revision)
        })
    }

    /** Builds the affected entries from file events, without publishing or replacing the committed revision. */
    stage(changes: readonly FileChange[]): Promise<Revision> {
        return this.#queue.apply(() => this.#stageNow(changes))
    }

    /**
     * Applies file events and commits the resulting revision; mutations are serialized.
     * A failed revision leaves the committed one in place and rejects with its diagnostics.
     */
    apply(changes: readonly FileChange[]): Promise<Revision> {
        return this.#queue.apply(() => this.#applyNow(changes))
    }

    /** `apply`, then the committed revision's `.tx/` types, as one unit of the queue (the session API's commit). */
    applyWithTypes(
        changes: readonly FileChange[]
    ): Promise<{ revision: Revision; types: TypesResult }> {
        return this.#queue.apply(async () => {
            const revision = await this.#applyNow(changes)
            return { revision, types: await this.#typesOf(revision) }
        })
    }

    #stageNow(changes: readonly FileChange[]): Promise<Revision> {
        this.#runs.observe(changes)
        return this.#build(true)
    }

    async #applyNow(changes: readonly FileChange[]): Promise<Revision> {
        const revision = await this.#stageNow(changes)
        await this.commit(revision).catch((error: unknown) => {
            this.#rejected = revision
            throw error
        })
        return revision
    }

    /**
     * What `apply` of `overlay` (absolute path → bytes, each an existing file) would commit, computed in the queue on
     * the proposal host (session reference C): the entries `apply` would run read through the overlay, the
     * others keep their revisions, and nothing of the session changes. `base` is the committed revision it is over.
     */
    propose(
        overlay: ReadonlyMap<string, string>
    ): Promise<{ base: Revision; outcome: ProposalOutcome }> {
        this.#assertLive()
        return this.#queue.run(async () => {
            const base = this.#committed
            if (base === null)
                throw new TxError(
                    'TX0001',
                    'there is no committed revision to propose over'
                )
            const changes = [...overlay.keys()].map((file) => ({
                file,
                kind: 'change' as const,
            }))
            const outcome = await this.#parts.proposals.run(
                {
                    committed: base.entries,
                    specs: this.#runs.specs(),
                    kept: (id) => this.#runs.keptWith(id, changes),
                },
                overlay
            )
            return { base, outcome }
        })
    }

    /**
     * Renders and commits the `.tx/` types of a revision's entries (default:
     * the committed revision), after its commit (architecture §8). Queued behind the
     * session's mutations; a state the revision no longer holds is loaded again
     * for the probes a new catalogue layer needs.
     */
    renderTypes(revision?: Revision): Promise<TypesResult> {
        return this.#queue.run(async () => {
            const target = revision ?? this.#committed
            if (target === null)
                throw new TxError(
                    'TX0001',
                    'there is no committed revision to render types for'
                )
            return await this.#typesOf(target)
        })
    }

    #typesOf(target: Revision, superseded?: Superseded): Promise<TypesResult> {
        return this.#render(
            ...revisionTypes(target),
            this.#runs.clock(),
            superseded
        )
    }

    /**
     * `tx prepare` (architecture §3.2): the knowledge prefix of the pipeline for each
     * selected entry, then its types. Writes only the generated root.
     */
    prepare(): Promise<PreparedTypes> {
        return this.#queue.run(async () => {
            const clock = this.#runs.clock()
            const result = await this.#render(
                this.#runs.specs(),
                async (spec) =>
                    typesInput(
                        await this.#parts.pipeline.knowledge(spec, clock)
                    ),
                clock
            )
            const { stages, wallMs } = clock.finish()
            const start = this.#startStages
            return {
                ...result,
                stages: [...start, ...stages],
                wallMs:
                    wallMs + start.reduce((sum, stage) => sum + stage.ms, 0),
            }
        })
    }

    async #render(
        ...args: Parameters<TypesRun['render']>
    ): Promise<TypesResult> {
        this.#assertLive()
        try {
            return await this.#parts.typesRun.render(...args)
        } catch (error) {
            return this.#failed(error)
        }
    }

    /** A failed run leaves no loaded state (the host may have respawned without it); a superseded one keeps it. */
    #failed(error: unknown): never {
        if (error instanceof SupersededWork) throw error
        this.#parts.pipeline.reset()
        throw asDiagnosticError(error)
    }

    /** Warms host knowledge and standby between edits (queued behind mutations). */
    warm(): Promise<void> {
        return this.#queue.run(() => this.#warm())
    }

    async #warm(): Promise<void> {
        this.#assertLive()
        try {
            await this.#parts.pipeline.warm(this.#runs.clock())
        } catch (error) {
            this.#failed(error)
        }
    }

    /** Post-commit types and optional warm work; stops quietly when an `apply` waits behind it (architecture §8). */
    afterCommit(work: {
        readonly warm: boolean
        readonly typed?: () => void
    }): Promise<void> {
        return this.#queue.after(async () => {
            const { superseded } = this.#queue
            if (this.#committed === null) return
            await this.#typesOf(this.#committed, superseded)
            work.typed?.()
            if (work.warm && !superseded()) await this.#warm()
        })
    }

    /** Resolves when every queued mutation has settled. */
    settled(): Promise<void> {
        return this.#queue.settled()
    }

    /** The entries this session builds (`entries`, default every one) and each one's CSS entry file, from the config. */
    configuredEntries(): readonly {
        readonly id: string
        readonly css: string
    }[] {
        return this.#runs.specs()
    }

    /** The committed CSS of an entry (default: the default entry). */
    css(entry: string = this.config.defaultEntry): string {
        const revision = this.#committed?.entries.get(entry)
        if (!revision)
            throw new TxError('TX0001', `entry ${entry} has no committed CSS`, {
                entryId: entry,
            })
        return revision.css
    }

    /** The residual of a module of the committed revision and its map, or `null` (`committedResidual`). */
    transform(file: string, code?: string): ResidualModule | null {
        return committedResidual(this.root, this.#committed, file, code)
    }

    async dispose(): Promise<void> {
        if (this.#disposed) return
        this.#disposed = true
        this.#resolver.close()
        await Promise.all([
            this.#host.dispose(),
            this.#parts.proposals.dispose(),
        ])
    }

    #assertLive(): void {
        if (this.#disposed)
            throw new TxError('TX0001', 'the session has been disposed')
    }
}
