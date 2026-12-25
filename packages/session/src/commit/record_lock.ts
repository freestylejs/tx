import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { compareUtf8, TxError } from '@tailwind-x/model'

/** How long a publication waits for another before it fails, writing nothing. */
const PATIENCE_MS = 120_000

const PAUSE_MS = 20

/** Why a lock cannot be made in a place at all: it or a directory on the way cannot be written there. */
const UNAVAILABLE: ReadonlySet<string> = new Set([
    'EACCES',
    'EPERM',
    'EROFS',
    'ENOTDIR',
])

/** The lock files this process holds now: one with its number that it does not hold is one it could not remove. */
const HELD = new Set<string>()

/** What a publication holds its lock with (`PublicationLock`): whether it may remove former outputs. */
export interface PublicationHold {
    readonly removes: boolean
}

/**
 * The publication lock of the configs of a repository or workspace (`OutputRecords.lockPlaces`): the lock file in each
 * of its places that this process can make one in, held together. The places follow from the layout, never from what
 * this process may write, so two publications both try each one; a place one cannot write is passed, and one the other
 * holds is waited for. They meet in every place both can write, whatever each can write besides.
 *
 * A publication also holds the places of each repository or workspace whose files it claims
 * (`OutputRecords.claimPlaces`): a config there that would remove one of them holds those too. All are taken in one
 * order (by path), the same in every process, so no two publications wait for each other.
 *
 * A publication removes former outputs only while it holds the first of its own places: a claim written meanwhile by
 * another config would come too late, and that other holds the first place too, or a later one this holds as well.
 * Where it can make no lock in any of its own places (a project in no repository or workspace, a checkout mounted
 * read-only), it holds its config's record's own lock (`fallback`) as well, after every other, and removes nothing: two
 * builds of the config meet there even when one also claims files of another workspace.
 */
export class PublicationLock {
    readonly #own: readonly string[]
    readonly #places: readonly string[]
    readonly #fallback: string

    constructor(
        own: readonly string[],
        claimed: readonly string[],
        fallback: string
    ) {
        this.#own = own
        this.#places = [...new Set([...own, ...claimed])].sort(compareUtf8)
        this.#fallback = fallback
    }

    async holding<T>(work: (hold: PublicationHold) => Promise<T>): Promise<T> {
        const held: RecordLock[] = []
        try {
            for (const place of this.#places) {
                const lock = new RecordLock(place)
                if (await lock.take()) held.push(lock)
            }
            const [first] = this.#own
            const removes =
                first !== undefined && held.some((lock) => lock.file === first)
            // Holding only another workspace's places, it still meets a build of its own config: last, after them all.
            if (!held.some((lock) => this.#own.includes(lock.file))) {
                const own = new RecordLock(this.#fallback)
                if (!(await own.take())) throw unavailable(this.#fallback)
                held.push(own)
            }
            return await work({ removes })
        } finally {
            for (const lock of held.toReversed()) await lock.release()
        }
    }
}

/**
 * One lock file, held by one publication at a time in any process: created only where none is. Two builds of one
 * config (`BRAND=a` and `BRAND=b` at once) would otherwise each write the record they read, and the one written last drops
 * the other's claims; a build of one config would remove a file another's claim, written meanwhile, needs. A lock whose
 * holder is no longer running is broken.
 */
export class RecordLock {
    readonly file: string
    /** The first directory `take` made for the file, which the work may leave empty. */
    #made: string | undefined

    /** `file`: the lock file. */
    constructor(file: string) {
        this.file = file
    }

    /**
     * Takes the lock, waiting while another publication holds it; `false`, with nothing made, when it cannot be made
     * there at all (the directory, or one on the way, cannot be written).
     */
    async take(): Promise<boolean> {
        let missing = true
        const until = Date.now() + PATIENCE_MS
        for (;;) {
            try {
                if (missing)
                    this.#made =
                        (await fs.mkdir(path.dirname(this.file), {
                            recursive: true,
                        })) ?? this.#made
                missing = false
                await fs.writeFile(this.file, `${process.pid}\n`, {
                    flag: 'wx',
                })
                HELD.add(this.file)
                return true
            } catch (error) {
                // ENOENT: another publication removed the directory it made between the two steps.
                missing = hasCode(error, 'ENOENT')
                if (missing) continue
                if (UNAVAILABLE.has(codeOf(error))) return this.#unavailable()
                if (!hasCode(error, 'EEXIST'))
                    throw new TxError(
                        'TX0004',
                        `the outputs could not be written: the publication lock ${this.file} could not be made (${codeOf(error)})`,
                        {
                            details: { path: this.file },
                            suggestedResolution:
                                'Make the directory of the lock writable; nothing was changed.',
                        }
                    )
            }
            const left = await this.#left()
            if (left === 'unavailable') return this.#unavailable()
            if (left === 'broken') continue
            if (Date.now() > until)
                throw new TxError(
                    'TX0004',
                    `the outputs could not be written: another publication has held ${this.file} for ${PATIENCE_MS / 1000} s`,
                    {
                        details: { path: this.file },
                        suggestedResolution:
                            'Wait for the other tx build or bundler to finish, or remove the lock file if no such process runs; nothing was changed.',
                    }
                )
            await delay(PAUSE_MS)
        }
    }

    /**
     * Gives the lock up, with the directories `take` made for it, while empty. A lock whose directory can no longer be
     * written (made read-only meanwhile) stays: it names this process, which holds it no more (`HELD`), and goes with it.
     */
    async release(): Promise<void> {
        HELD.delete(this.file)
        try {
            await fs.rm(this.file, { force: true })
        } catch (error) {
            if (!UNAVAILABLE.has(codeOf(error))) throw error
        }
        await removeEmpty(path.dirname(this.file), this.#made)
        this.#made = undefined
    }

    /** No lock here: with the directories it made, while empty. */
    async #unavailable(): Promise<false> {
        await removeEmpty(path.dirname(this.file), this.#made)
        this.#made = undefined
        return false
    }

    /**
     * Whether the lock is held still, or was left by a holder that runs no more, or by this process, which holds it no
     * more: a left one is removed (`broken`), or, where it cannot be, its place has no lock (`unavailable`).
     */
    async #left(): Promise<'held' | 'broken' | 'unavailable'> {
        const held = await holderOf(this.file)
        if (held === null) return 'held'
        const mine = held.pid === process.pid
        if (mine ? HELD.has(this.file) : isRunning(held.pid)) return 'held'
        // The same file still: a lock taken since by a live process stays.
        const now = await fs.stat(this.file).catch(() => null)
        if (now === null || now.ino !== held.ino) return 'held'
        try {
            await fs.rm(this.file, { force: true })
            return 'broken'
        } catch (error) {
            if (UNAVAILABLE.has(codeOf(error))) return 'unavailable'
            throw error
        }
    }
}

function unavailable(file: string): TxError {
    return new TxError(
        'TX0004',
        `the outputs could not be written: the publication lock ${file} could not be made`,
        {
            details: { path: file },
            suggestedResolution:
                'Make the directory of the lock writable; nothing was changed.',
        }
    )
}

/**
 * Removes `directory` and those above it up to `made`, while empty: a lock leaves no directory a publication that wrote
 * nothing there (`tx check`, a failed build) would not have made. One another holds is not empty, and stays.
 */
async function removeEmpty(
    directory: string,
    made: string | undefined
): Promise<void> {
    if (made === undefined) return
    for (
        let at = directory;
        at === made || at.startsWith(made + path.sep);
        at = path.dirname(at)
    ) {
        try {
            await fs.rmdir(at)
        } catch {
            return
        }
        if (at === made) return
    }
}

async function holderOf(
    file: string
): Promise<{ readonly pid: number; readonly ino: number } | null> {
    try {
        const stat = await fs.stat(file)
        const pid = Number.parseInt(await fs.readFile(file, 'utf8'), 10)
        // A lock being written has no number yet: its holder is alive.
        return Number.isSafeInteger(pid) && pid > 0
            ? { pid, ino: stat.ino }
            : null
    } catch (error) {
        if (hasCode(error, 'ENOENT')) return null
        throw error
    }
}

function isRunning(pid: number): boolean {
    try {
        process.kill(pid, 0)
        return true
    } catch (error) {
        // EPERM: it runs, as another user.
        return !hasCode(error, 'ESRCH')
    }
}

function hasCode(error: unknown, code: string): boolean {
    return codeOf(error) === code
}

function codeOf(error: unknown): string {
    const code: unknown =
        error instanceof Error && 'code' in error
            ? Reflect.get(error, 'code')
            : undefined
    return typeof code === 'string' ? code : String(error)
}
