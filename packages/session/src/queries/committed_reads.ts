import path from 'node:path'
import type { ReadEntry, TailwindHost } from '@tailwind-x/model'
import { FileReadSetCheck, type ReadSetCheck } from '@tailwind-x/tailwind'
import type { EntryRevision } from '../pipeline/entry_revision.ts'
import { isNotLoaded } from '../pipeline/host_errors.ts'
import type { RunReadFiles } from '../pipeline/run_ledger.ts'
import type { CommittedState } from './candidate_query.ts'

/** An entry run's recorded reads: everything its answers may depend on, or `null` when the host cannot vouch for them. */
export type RunReads = readonly ReadEntry[] | null

/** One read's identity in a read set: its kind and path (the variable name for `env`). */
export const readKey = (entry: ReadEntry) => `${entry.kind}\u0000${entry.path}`

/**
 * What an entry's run read, as the user-code host recorded it for the entry's state when the run ended (session
 * reference F): the state's own reads (`stateReads`): its load's, environment variables included, everything its
 * later requests read (a plugin's reads while classes compile), and what a module it shares with another entry's
 * state read for that state, at its import or while a request ran (one cached instance: the read can be this
 * entry's answer too). Never another entry's stylesheet or a plugin only that entry loads. A candidate query answers
 * for a committed revision only while every one of them still holds. Coarser than the state's identity on purpose: a
 * change to any recorded read refuses until `apply`, never an answer from another state. The Level 2 store key keeps
 * the state reads alone.
 *
 * When the host holds no state any more (its child respawned since the run: a file it read changed, or it stopped), or
 * the reads do not hold the state's load-time reads with their digests, the child that answered is not the one that
 * ran the entry: the reads are unknown (`null`), a query refuses and the run ledger never keeps the revision.
 */
export class CommittedReads implements RunReadFiles {
    readonly #host: TailwindHost
    readonly #root: string
    readonly #runs = new WeakMap<EntryRevision, RunReads>()
    readonly #files = new WeakMap<EntryRevision, ReadonlySet<string>>()
    readonly #held = new WeakMap<EntryRevision, readonly ReadEntry[]>()
    readonly #check: ReadSetCheck

    constructor(
        host: TailwindHost,
        root: string,
        check: ReadSetCheck = new FileReadSetCheck(process.env, {
            everyRead: true,
        })
    ) {
        this.#host = host
        this.#root = root
        this.#check = check
    }

    /** Records `revision`'s reads once, right after its run; a kept revision keeps the reads its run recorded. */
    async record(revision: EntryRevision): Promise<void> {
        if (this.#runs.has(revision)) return
        let entries: readonly ReadEntry[]
        try {
            entries = (await this.#host.stateReads()).result.entries
        } catch (error) {
            if (!isNotLoaded(error)) throw error
            this.#runs.set(revision, null)
            return
        }
        const known = new Map(entries.map((entry) => [readKey(entry), entry]))
        const held = revision.reads.every(
            (entry) => known.get(readKey(entry))?.digest === entry.digest
        )
        this.#runs.set(revision, held ? entries : null)
        if (!held) return
        this.#files.set(
            revision,
            new Set(
                entries
                    .filter((entry) => entry.kind !== 'env')
                    .map((entry) => path.resolve(this.#root, entry.path))
            )
        )
        this.#held.set(
            revision,
            entries.filter((entry) => entry.scope === 'user')
        )
    }

    /** The complete known state reads for a watch plan, falling back to the revision's load evidence. */
    watchReads(revision: EntryRevision): readonly ReadEntry[] {
        return this.#runs.get(revision) ?? revision.reads
    }

    /** The files `revision`'s run read, absolute; `null` when its reads are unknown or were never recorded. */
    files(revision: EntryRevision): ReadonlySet<string> | null {
        return this.#files.get(revision) ?? null
    }

    /**
     * Whether every read of the project `revision`'s run recorded still holds: each file, module, stylesheet and listing
     * outside the Tailwind package with its bytes on the disk now (through whatever link its path is today), and each
     * variable with its value. `false` when unknown.
     */
    readsHold(revision: EntryRevision): boolean {
        const held = this.#held.get(revision)
        return (
            held !== undefined &&
            this.#check.firstChanged(this.#root, {
                entries: held,
                digest: '',
            }) === null
        )
    }

    /** What a candidate query answers for: `revision`, with the reads its run recorded (`null`: unknown). */
    state(revision: EntryRevision): CommittedState {
        return {
            root: this.#root,
            summary: revision.summary,
            projection: revision.projection,
            ruleSheet: { css: revision.css, candidates: revision.candidates },
            reads: this.#runs.get(revision) ?? null,
        }
    }
}
