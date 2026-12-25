import fs from 'node:fs/promises'
import path from 'node:path'
import { compareUtf8, hashObject, TxError } from '@tailwind-x/model'
import { DEFAULT_CONFIG_FILE } from '../config/project_config.ts'
import type { ProposalOutcome } from '../proposal/proposal_engine.ts'
import { type FileChange, type Revision, Session } from '../session.ts'
import { STORE_DIRECTORY } from '../store/knowledge_store.ts'
import type {
    TxBuildSessionOptions,
    TxCandidateAnswer,
    TxCandidateKind,
    TxCandidateQuery,
    TxCatalogueAnswer,
    TxChangeBatch,
    TxDevelopmentBuildSession,
    TxDiagnosticData,
    TxFileEvidence,
    TxProjectSnapshot,
    TxProposal,
    TxProposalBatch,
    TxRevision,
    TxTransformRequest,
    TxTransformResult,
    TxTransition,
} from './contracts.ts'
import {
    admitProposal,
    assertProposalBatch,
    ProposalQueue,
} from './proposals.ts'
import { RevisionView } from './revision_view.ts'
import { cssRoutes, SnapshotBuilder } from './snapshot.ts'
import { type Committed, transition } from './transition.ts'

/**
 * A development build session (architecture §10.5, `@tailwind-x/core/session`): `TxDevelopmentBuildSession` over the
 * engine's session. A committed revision renders its types in the same unit of work, so a snapshot's generated files are
 * the revision's own. The CSS is the caller's to serve: no output file is written.
 */
export function createDevelopmentBuildSession(
    options: TxBuildSessionOptions
): TxDevelopmentBuildSession {
    return new DevelopmentSession(options)
}

/** What `Session.start` takes for the session API's options. */
export function sessionOptionsOf(options: TxBuildSessionOptions) {
    const root = path.resolve(options.rootDirectory)
    const { config } = options
    return {
        root,
        configFile: path.resolve(
            root,
            config.kind === 'file' ? config.file : DEFAULT_CONFIG_FILE
        ),
        ...(config.kind === 'object' ? { config: config.config } : {}),
        ...(options.cacheMode ? { store: options.cacheMode } : {}),
        ...(options.entries ? { entries: options.entries } : {}),
        ...(options.sourceFiles ? { sourceFiles: options.sourceFiles } : {}),
    }
}

/** A snapshot builder for a session's committed and proposed revisions. */
export function snapshotsOf(session: Session): SnapshotBuilder {
    return new SnapshotBuilder({
        root: session.root,
        configFile: session.config.file,
        configFromFile: session.config.fromFile,
        configDigest: hashObject(session.config.config),
        generatedRoot: session.generatedRoot,
        storeDirectory: path.join(session.root, STORE_DIRECTORY),
    })
}

/** The `.tx/` files of a types render, by absolute path. */
export function generatedOf(
    root: string,
    files: ReadonlyMap<string, string>
): Map<string, string> {
    return new Map(
        [...files].map(([file, text]) => [path.resolve(root, file), text])
    )
}

class DevelopmentSession implements TxDevelopmentBuildSession {
    readonly #options: TxBuildSessionOptions
    #session: Session | null = null
    #snapshots: SnapshotBuilder | null = null
    #committed: Committed | null = null
    #view: RevisionView | null = null
    /** Each committed internal revision's snapshot: a proposal reports the base it ran over. */
    readonly #byRevision = new WeakMap<Revision, Committed>()
    /** Files changed by applies that failed since the last commit. */
    readonly #rejected = new Set<string>()
    /** Includes source materialization and snapshot adoption, before the internal session queue. */
    #queue: Promise<unknown> = Promise.resolve()
    readonly #proposals = new ProposalQueue(
        (batch) => this.#enqueue(() => this.#propose(batch)),
        // A proposal exists only after the first commit.
        () => this.#committed!.snapshot.revision
    )
    #starting = false
    #disposed = false

    constructor(options: TxBuildSessionOptions) {
        this.#options = options
    }

    async start(): Promise<TxTransition> {
        this.#assertLive()
        if (this.#starting)
            throw new TxError('TX0001', 'the session is already started')
        this.#starting = true
        const session = await Session.start({
            ...sessionOptionsOf(this.#options),
            css: 'served',
        })
        if (this.#disposed) {
            await session.dispose()
            throw new TxError('TX0001', 'the session has been disposed')
        }
        this.#session = session
        this.#snapshots = snapshotsOf(session)
        return this.#commit(session, [])
    }

    async apply(batch: TxChangeBatch): Promise<TxTransition> {
        const session = this.#started()
        this.#proposals.overtake()
        return this.#enqueue(async () => {
            const changes = await materialize(session.root, batch)
            try {
                return await this.#commit(session, changes)
            } catch (error) {
                for (const change of changes) this.#rejected.add(change.file)
                throw error
            }
        })
    }

    async diagnose(): Promise<readonly TxDiagnosticData[]> {
        const session = this.#started()
        return this.#enqueue(async () => {
            if (this.#rejected.size === 0) return []
            // The owners of a rejected file are the session's: committed entries that read it, and those whose build
            // of the disk reads it (a created file, which no committed entry read yet).
            return session.diagnose(new Set(this.#rejected))
        })
    }

    reachableCss(entryId: string, modules: readonly string[]): Promise<string> {
        const session = this.#started()
        return this.#enqueue(() =>
            session.reachableCss(
                entryId,
                modules.map((file) => path.resolve(session.root, file))
            )
        )
    }

    rejectedFiles(): readonly string[] {
        this.#started()
        return [...this.#rejected].sort(compareUtf8)
    }

    current(): TxProjectSnapshot {
        return this.#current().snapshot
    }

    css(entryId: string): string {
        this.#current()
        return this.#view!.css(entryId)
    }

    transform(input: TxTransformRequest): TxTransformResult | null {
        this.#current()
        return this.#view!.transform(input)
    }

    evidence(file: string): TxFileEvidence | null {
        this.#current()
        return this.#view!.evidence(file)
    }

    propose(batch: TxProposalBatch): Promise<TxProposal> {
        this.#current()
        assertProposalBatch(batch)
        return this.#proposals.submit(batch)
    }

    catalogue(entryId: string): Promise<TxCatalogueAnswer> {
        const session = this.#started()
        this.#entry(entryId)
        return this.#enqueue(async () => {
            const catalogue = await session.catalogue(entryId)
            const { snapshot } = this.#current()
            return Object.freeze({
                revision: snapshot.revision,
                resolvedStateDigest: this.#entry(entryId).resolvedStateDigest,
                ...catalogue,
            })
        })
    }

    candidates<K extends TxCandidateKind>(
        entryId: string,
        query: TxCandidateQuery<K>
    ): Promise<TxCandidateAnswer<K>> {
        const session = this.#started()
        assertCandidateQuery(query)
        this.#entry(entryId)
        const kinds = [...query.kinds]
        const candidates = [...query.candidates]
        return this.#enqueue(async () => {
            const results = await session.candidates(entryId, kinds, candidates)
            const { snapshot } = this.#current()
            return Object.freeze({
                revision: snapshot.revision,
                resolvedStateDigest: this.#entry(entryId).resolvedStateDigest,
                results,
            })
        })
    }

    async dispose(): Promise<void> {
        if (this.#disposed) return
        this.#disposed = true
        this.#proposals.close()
        await this.#queue
        await this.#session?.dispose()
    }

    #enqueue<T>(work: () => Promise<T>): Promise<T> {
        const run = this.#queue.then(work)
        this.#queue = run.catch(() => undefined)
        return run
    }

    /** Builds and commits after `changes` with the revision's types, then reports the transition. */
    async #commit(
        session: Session,
        changes: readonly FileChange[]
    ): Promise<TxTransition> {
        const { revision, types } = await session.applyWithTypes(changes)
        this.#rejected.clear()
        const next: Committed = {
            snapshot: this.#snapshots!.snapshot(
                [...revision.entries.values()],
                generatedOf(session.root, types.files)
            ),
            entries: revision.entries,
        }
        const result = transition(this.#committed, next)
        this.#committed = next
        this.#view = new RevisionView(session.root, next)
        this.#byRevision.set(revision, next)
        return result
    }

    /** One proposal, run by the queue (session reference C2–C4). */
    async #propose(batch: TxProposalBatch): Promise<TxProposal> {
        const session = this.#started()
        const committed = this.#current()
        const admission = await admitProposal(batch, {
            root: session.root,
            snapshot: committed.snapshot,
            generatedRoot: session.generatedRoot,
            configFile: session.config.file,
        })
        if (admission.kind === 'refused')
            return Object.freeze({
                kind: 'rejected',
                baseRevision: committed.snapshot.revision,
                diagnostics: Object.freeze([...admission.diagnostics]),
            })
        const { base, outcome } = await session.propose(admission.overlay)
        const baseRevision = (this.#byRevision.get(base) ?? committed).snapshot
            .revision
        return this.#proposalOf(
            session,
            baseRevision,
            outcome,
            admission.overlay
        )
    }

    #proposalOf(
        session: Session,
        baseRevision: TxRevision,
        outcome: ProposalOutcome,
        overlay: ReadonlyMap<string, string>
    ): TxProposal {
        if (outcome.kind === 'moved')
            return Object.freeze({
                kind: 'stale',
                baseRevision,
                cause: 'input-moved',
            })
        if (outcome.kind === 'failed')
            return Object.freeze({
                kind: 'rejected',
                baseRevision,
                diagnostics: Object.freeze([...outcome.diagnostics]),
            })
        const proposed: Committed = {
            snapshot: this.#snapshots!.snapshot(
                [...outcome.entries.values()],
                outcome.generated,
                overlay
            ),
            entries: outcome.entries,
        }
        const revision = proposed.snapshot.revision
        if (revision === baseRevision)
            return Object.freeze({ kind: 'unchanged', baseRevision })
        const view = new RevisionView(session.root, proposed)
        return Object.freeze({
            kind: 'proposed',
            baseRevision,
            revision,
            warnings: Object.freeze([...outcome.diagnostics]),
            routes: cssRoutes(proposed.snapshot),
            css: (entryId: string) => view.css(entryId),
            transform: (input: TxTransformRequest) => view.transform(input),
            evidence: (file: string) => view.evidence(file),
        })
    }

    #started(): Session {
        this.#assertLive()
        if (this.#session === null)
            throw new TxError('TX0001', 'the session is not started')
        return this.#session
    }

    #current(): Committed {
        this.#started()
        if (this.#committed === null)
            throw new TxError('TX0001', 'the session has no committed revision')
        return this.#committed
    }

    #entry(entryId: string) {
        const entry = this.#current().snapshot.entries.get(entryId)
        if (entry === undefined)
            throw new TxError(
                'TX0001',
                `entry ${entryId} has no committed revision`,
                { entryId }
            )
        return entry
    }

    #assertLive(): void {
        if (this.#disposed)
            throw new TxError('TX0001', 'the session has been disposed')
    }
}

/** Writes each change's bytes before the run, so a valid edit stays on disk even when compiling fails (session reference D). */
async function materialize(
    root: string,
    batch: TxChangeBatch
): Promise<FileChange[]> {
    if (
        typeof batch !== 'object' ||
        batch === null ||
        !Array.isArray(batch.changes)
    )
        throw new TxError('TX0001', 'apply takes a change batch')
    const changes: FileChange[] = []
    for (const change of batch.changes) {
        const file = path.resolve(root, change.file)
        if (change.kind === 'delete') {
            await fs.rm(file, { force: true })
            changes.push({ file, kind: 'unlink' })
            continue
        }
        if (change.source !== undefined) {
            await fs.mkdir(path.dirname(file), { recursive: true })
            await fs.writeFile(file, change.source)
        }
        changes.push({
            file,
            kind: change.kind === 'create' ? 'add' : 'change',
        })
    }
    return changes
}

const QUERY_KINDS = new Set(['validate', 'classify', 'order', 'facts', 'rules'])

/** A candidate query that is not one throws TX0001 at once (session reference F). */
function assertCandidateQuery(
    query: unknown
): asserts query is TxCandidateQuery {
    const value = query as {
        kind?: unknown
        kinds?: unknown
        candidates?: unknown
    } | null
    if (
        typeof value !== 'object' ||
        value === null ||
        value.kind !== undefined ||
        !Array.isArray(value.candidates) ||
        !value.candidates.every((item) => typeof item === 'string') ||
        !Array.isArray(value.kinds) ||
        value.kinds.length === 0 ||
        !value.kinds.every(
            (item) => typeof item === 'string' && QUERY_KINDS.has(item)
        )
    )
        throw invalidCandidateQuery()
}

function invalidCandidateQuery(): TxError {
    return new TxError(
        'TX0001',
        'candidates takes { kinds, candidates } with kinds from ' +
            '"validate" | "classify" | "order" | "facts" | "rules"'
    )
}
