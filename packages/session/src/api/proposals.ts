import fs from 'node:fs/promises'
import path from 'node:path'
import { type TxDiagnostic, TxError } from '@tailwind-x/model'
import type {
    TxFileRole,
    TxProjectSnapshot,
    TxProposal,
    TxProposalBatch,
    TxRevision,
} from './contracts.ts'
import { FileOverlay, realFile } from '../pipeline/file_identity.ts'

/** A call that is not a proposal batch throws TX0001 at once (session reference C2). */
export function assertProposalBatch(
    batch: unknown
): asserts batch is TxProposalBatch {
    const changes = (batch as { changes?: unknown } | null)?.changes
    const valid =
        typeof batch === 'object' &&
        batch !== null &&
        Array.isArray(changes) &&
        changes.every((change: unknown) => {
            const item = change as {
                kind?: unknown
                file?: unknown
                source?: unknown
            } | null
            return (
                typeof item === 'object' &&
                item !== null &&
                item.kind === 'update' &&
                typeof item.file === 'string' &&
                typeof item.source === 'string'
            )
        })
    if (!valid)
        throw new TxError(
            'TX0001',
            'propose takes { changes: { kind: "update", file, source }[] }',
            {
                suggestedResolution:
                    'Pass only updates of existing files, each with a string file and source.',
            }
        )
}

/** What admission needs of the session: the committed snapshot and the paths only TX or the user's config own. */
export interface AdmissionContext {
    readonly root: string
    readonly snapshot: TxProjectSnapshot
    /** The generated root (`typegen.output`), absolute. */
    readonly generatedRoot: string
    readonly configFile: string
}

export type Admission =
    | {
          readonly kind: 'admitted'
          /**
           * The batch's bytes by path: each file's canonical path, and the path as written when it differs; read by any
           * name of the file (`FileOverlay`).
           */
          readonly overlay: ReadonlyMap<string, string>
      }
    | {
          readonly kind: 'refused'
          readonly diagnostics: readonly TxDiagnostic[]
      }

const ADMITTED_ROLES = new Set<TxFileRole>(['source', 'css-entry'])

/** Files module resolution reads: never a `source` or `css-entry`, whatever the committed graph says. */
const RESOLVER_FILE = /^(?:package\.json|[jt]sconfig(?:\..*)?\.json)$/u

/**
 * Admits a proposal batch (session reference C2): each change's path must exist inside the project, and every role the
 * committed revision gives its canonical path must be `source` or `css-entry` (the most restrictive wins). A generated
 * file, a TX-owned path, the config, a manifest or tsconfig, a Tailwind dependency, or another entry's `@import`ed
 * stylesheet is refused with TX0004, and the proposal is `rejected`.
 */
export async function admitProposal(
    batch: TxProposalBatch,
    context: AdmissionContext
): Promise<Admission> {
    const overlay = new FileOverlay()
    const diagnostics: TxDiagnostic[] = []
    const roles = rolesByFile(context.snapshot)
    const configFile = await fs
        .realpath(context.configFile)
        .catch(() => context.configFile)
    for (const change of batch.changes) {
        const written = path.resolve(context.root, change.file)
        const refusal = await refusalOf(written, roles, configFile, context)
        if (typeof refusal === 'string') {
            diagnostics.push(
                new TxError(
                    'TX0004',
                    `propose cannot update ${change.file}: ${refusal}`,
                    {
                        location: { file: written, line: 1, column: 1 },
                        suggestedResolution:
                            'Propose updates of the project source files and CSS entries an entry builds; apply anything else.',
                    }
                ).diagnostic
            )
            continue
        }
        overlay.set(refusal.canonical, change.source)
        if (written !== refusal.canonical) overlay.set(written, change.source)
    }
    return diagnostics.length > 0
        ? { kind: 'refused', diagnostics }
        : { kind: 'admitted', overlay }
}

async function refusalOf(
    written: string,
    roles: ReadonlyMap<string, ReadonlySet<TxFileRole>>,
    configFile: string,
    context: AdmissionContext
): Promise<string | { canonical: string }> {
    let canonical: string
    try {
        canonical = await fs.realpath(written)
        if (!(await fs.stat(canonical)).isFile()) return 'it is not a file'
    } catch {
        return 'it does not exist (a proposal only updates existing files)'
    }
    const inside = (directory: string) => {
        const relative = path.relative(directory, canonical)
        return !relative.startsWith('..') && !path.isAbsolute(relative)
    }
    if (!inside(context.root)) return 'it is outside the project root'
    if (
        inside(context.generatedRoot) ||
        context.snapshot.generatedFiles.has(canonical as never)
    )
        return 'it is a generated file'
    if (
        context.snapshot.ownedDirectories.some((directory) => inside(directory))
    )
        return 'it is a TX-owned file'
    if (canonical === configFile) return 'it is the TX config'
    if (RESOLVER_FILE.test(path.basename(canonical)))
        return 'module resolution reads it'
    for (const role of [
        ...(roles.get(canonical) ?? []),
        ...(roles.get(written) ?? []),
    ])
        if (!ADMITTED_ROLES.has(role)) return `it is a ${role}`
    return { canonical }
}

/**
 * Every role each file has in any entry of the committed revision, by the path the entry knows it under and by its
 * real path: a file one entry builds and another imports through a symbolic link has both roles under its real path.
 */
function rolesByFile(
    snapshot: TxProjectSnapshot
): Map<string, Set<TxFileRole>> {
    const roles = new Map<string, Set<TxFileRole>>()
    const add = (file: string, role: TxFileRole) => {
        const own = roles.get(file) ?? new Set<TxFileRole>()
        own.add(role)
        roles.set(file, own)
    }
    for (const entry of snapshot.entries.values())
        for (const record of entry.inputGraph.files) {
            add(record.id, record.role)
            const real = realFile(record.id)
            if (real !== record.id) add(real, record.role)
        }
    return roles
}

interface Job {
    readonly batch: TxProposalBatch
    /** The committed revision when the job started; `null` while queued. */
    base: TxRevision | null
    overtaken: boolean
    readonly resolve: (proposal: TxProposal) => void
    readonly reject: (error: unknown) => void
}

/**
 * The proposal queue (session reference C5): at most one running and one queued proposal. A new proposal replaces the
 * queued one, which settles `stale`. A running proposal settles `stale` when a later `apply` or `propose` is accepted
 * before it settles, or the session is disposed. Work other than proposals runs in the session's own queue, which a
 * queued proposal enters only when it starts: it waits for at most the one running proposal.
 */
export class ProposalQueue {
    readonly #run: (batch: TxProposalBatch) => Promise<TxProposal>
    readonly #current: () => TxRevision
    #running: Job | null = null
    #queued: Job | null = null

    /**
     * @param run computes one proposal; it is never called for two jobs at once.
     * @param current the committed revision now: the base a job that never started reports.
     */
    constructor(
        run: (batch: TxProposalBatch) => Promise<TxProposal>,
        current: () => TxRevision
    ) {
        this.#run = run
        this.#current = current
    }

    submit(batch: TxProposalBatch): Promise<TxProposal> {
        return new Promise<TxProposal>((resolve, reject) => {
            this.#replaceQueued()
            this.overtake()
            this.#queued = {
                batch,
                base: null,
                overtaken: false,
                resolve,
                reject,
            }
            this.#next()
        })
    }

    /** A later `apply` was accepted: the running proposal, if any, settles `stale`. */
    overtake(): void {
        if (this.#running !== null) this.#running.overtaken = true
    }

    /** The session is being disposed: the queued and the running proposal settle `stale`. */
    close(): void {
        this.#replaceQueued()
        this.overtake()
    }

    #replaceQueued(): void {
        const queued = this.#queued
        if (queued === null) return
        this.#queued = null
        queued.resolve(stale(this.#current()))
    }

    #next(): void {
        const job = this.#queued
        if (this.#running !== null || job === null) return
        this.#queued = null
        this.#running = job
        job.base = this.#current()
        this.#run(job.batch)
            .then(
                (proposal) =>
                    job.resolve(job.overtaken ? stale(job.base!) : proposal),
                (error: unknown) =>
                    job.overtaken
                        ? job.resolve(stale(job.base!))
                        : job.reject(error)
            )
            .finally(() => {
                this.#running = null
                this.#next()
            })
    }
}

const stale = (baseRevision: TxRevision): TxProposal =>
    Object.freeze({ kind: 'stale', baseRevision, cause: 'overtaken' })
