import type { EntryRevision } from './entry_pipeline.ts'
import { FileIdentity } from './file_identity.ts'

/** A file event a host reports (architecture §8, the edit grain). */
export interface FileChange {
    readonly file: string
    readonly kind: 'add' | 'change' | 'unlink'
}

/** What each recorded run read, as the user-code host recorded it for its state. */
export interface RunReadFiles {
    /** The files the run that produced `revision` read, absolute, as the code that read them named them; `null` when unknown. */
    files(revision: EntryRevision): ReadonlySet<string> | null
    /**
     * Whether every read of the project that run recorded still holds: its files' bytes on the disk now, its variables'
     * values. A file changed without an event naming it (a path replaced by a link to another file) fails it.
     */
    readsHold(revision: EntryRevision): boolean
}

/**
 * Each entry's last successful run and every file event since it (architecture §8): an entry keeps that run's revision, and
 * runs no stage, when no event since can concern it. Events are kept per entry, not since the last commit, so an
 * entry that a failed run skipped is never judged against a commit it did not see. A revision depends on its inputs
 * and on every file its run read (`RunReadFiles`: a plugin's reads while classes compile included), under any name
 * of the file (`FileIdentity`: a symbolic link and its target are one file, the link followed where it points when
 * the entry is judged). A run whose reads are unknown, or one of whose recorded reads of the project no longer holds
 * (a file with other bytes, a variable with another value), depends on every event.
 */
export class RunLedger {
    readonly #reads: RunReadFiles
    readonly #runs = new Map<
        string,
        { readonly revision: EntryRevision; readonly since: FileChange[] }
    >()
    /** Each judged revision's inputs and read files as files, built once, when a keep needs them. */
    readonly #identities = new WeakMap<EntryRevision, FileIdentity>()

    constructor(reads: RunReadFiles) {
        this.#reads = reads
    }

    /** File events reported by a host, for every entry's next judgement. */
    observe(changes: readonly FileChange[]): void {
        for (const run of this.#runs.values()) run.since.push(...changes)
    }

    /** An entry ran and produced `revision`. */
    ran(entry: string, revision: EntryRevision): void {
        this.#runs.set(entry, { revision, since: [] })
    }

    /**
     * An entry's last revision when no event since its run can concern it, else `null`. Every event must change the
     * content of a file that another entry's revision depends on and its own does not. A file no entry knows (a
     * `tsconfig.json`, a new or deleted file) may concern every entry.
     */
    kept(entry: string): EntryRevision | null {
        return this.keptWith(entry, [])
    }

    /**
     * What `kept` would answer after `extra` is observed, observing nothing: a proposal's entries are the ones `apply`
     * of the same batch would run (session reference C6.1).
     */
    keptWith(
        entry: string,
        extra: readonly FileChange[]
    ): EntryRevision | null {
        const run = this.#runs.get(entry)
        const since = [...(run?.since ?? []), ...extra]
        if (run === undefined || since.length === 0) return null
        if (this.#reads.files(run.revision) === null) return null
        for (const change of since) {
            if (change.kind !== 'change') return null
            if (this.#names(run.revision, change.file)) return null
            let known = false
            for (const [id, other] of this.#runs)
                if (id !== entry && this.#names(other.revision, change.file)) {
                    known = true
                    break
                }
            // Known to another entry under this name: the keep stands only if no name of it is this revision's.
            if (!known || this.#identity(run.revision).includes(change.file))
                return null
        }
        return this.#reads.readsHold(run.revision) ? run.revision : null
    }

    /** Whether `file`, as named, is one of `revision`'s inputs or a file its run read. */
    #names(revision: EntryRevision, file: string): boolean {
        return (
            revision.inputs.has(file) ||
            (this.#reads.files(revision)?.has(file) ?? false)
        )
    }

    /** `revision`'s inputs and read files as files (`#names`, under any name of each). */
    #identity(revision: EntryRevision): FileIdentity {
        let identity = this.#identities.get(revision)
        if (identity === undefined) {
            identity = new FileIdentity([
                ...revision.inputs,
                ...(this.#reads.files(revision) ?? []),
            ])
            this.#identities.set(revision, identity)
        }
        return identity
    }
}
