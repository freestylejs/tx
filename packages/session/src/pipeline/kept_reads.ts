import fs from 'node:fs'
import type { FileChange } from './run_ledger.ts'

/** How kept reads reach the disk. */
export interface TextReader {
    /** The file's size, modification and change times and inode, `null` when it cannot be stat'ed. */
    stamp(file: string): string | null
    read(file: string): Promise<string>
}

/**
 * The disk, through `node:fs`. A stamp is a synchronous `stat`: for an edit's many small files it costs a fraction of
 * as many promises, and a `stat` never waits on a FIFO. A read stays asynchronous.
 */
export const DISK_READER: TextReader = {
    stamp(file) {
        try {
            const stat = fs.statSync(file, { throwIfNoEntry: false })
            return stat === undefined
                ? null
                : `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}`
        } catch {
            return null
        }
    },
    read: (file) => fs.promises.readFile(file, 'utf8'),
}

/** A text as it was read, with the stamp its file had just before. */
interface Read {
    readonly text: string
    readonly stamp: string | null
}

interface KeptText {
    readonly read: Promise<Read>
    /** The run that read or checked it last: within that run it is used as it is. */
    readonly run: number
}

/** A kept text whose file is gone: a host missed its `unlink`, so every listing and resolution may be stale. */
export class VanishedFile extends Error {
    readonly file: string

    constructor(file: string) {
        super(`${file} was deleted since it was read`)
        this.file = file
    }
}

/**
 * Texts kept between runs (architecture §8, the edit row: changed files → affected entries), with listings shared only within
 * a run. Every run enumerates admission freshly, including adds a watcher missed. A file event drops a `change`'s
 * text, and the listings too when no listing names the file (a `.gitignore` Oxide reads); an `add` or an `unlink`, the
 * listings. A run that follows no file event (a full run) starts from nothing and reads everything again.
 *
 * Events are not trusted alone: a kept text is used in a later run only when one `stat` of its file still gives the
 * stamp it was read with, so a missed `change` costs a read and never a byte. Within one run a text is read once.
 */
export class KeptReads {
    readonly #reader: TextReader
    readonly #texts = new Map<string, KeptText>()
    readonly #listings = new Map<string, Promise<readonly string[]>>()
    /** Every file a kept listing names. */
    readonly #listed = new Set<string>()
    #run = 0
    /** Bumped by every drop: work that started before one keeps nothing. */
    #epoch = 0
    #diskReads = 0

    constructor(reader: TextReader = DISK_READER) {
        this.#reader = reader
    }

    /** How many texts were read from the disk so far (a stage note). */
    get diskReads(): number {
        return this.#diskReads
    }

    /** Starts a run. A run that follows no file event batch (`edit: false`) keeps nothing from before. */
    begin(edit: boolean): void {
        this.#run += 1
        if (!edit) this.clear()
        else this.relist()
    }

    /** The listing `list` makes for `key`, kept within this run; a failed listing is not kept. */
    listing(
        key: string,
        list: () => Promise<readonly string[]>
    ): Promise<readonly string[]> {
        const kept = this.#listings.get(key)
        if (kept !== undefined) return kept
        const epoch = this.#epoch
        const listed = list()
        this.#listings.set(key, listed)
        listed.then(
            (files) => {
                if (epoch !== this.#epoch) return
                for (const file of files) this.#listed.add(file)
            },
            () => {
                if (this.#listings.get(key) === listed)
                    this.#listings.delete(key)
            }
        )
        return listed
    }

    /** The texts of `files`, by path, in their order: kept ones whose stamp still holds, the others read now. */
    async read(files: readonly string[]): Promise<Map<string, string>> {
        const texts = await Promise.all(
            files.map(async (file) => [file, await this.#text(file)] as const)
        )
        return new Map(texts)
    }

    /** Drops what `changes` can change. */
    invalidate(changes: readonly FileChange[]): void {
        if (changes.length === 0) return
        this.#epoch += 1
        let listings = false
        for (const { file, kind } of changes) {
            this.#texts.delete(file)
            if (kind !== 'change' || !this.#listed.has(file)) listings = true
        }
        if (listings) this.#dropListings()
    }

    /** Drops everything: a state reload, a failed run, a full run. */
    clear(): void {
        this.#epoch += 1
        this.#texts.clear()
        this.#dropListings()
    }

    /** Drops every listing, including an in-flight answer, while retaining stamp-checked texts. */
    relist(): void {
        this.#epoch += 1
        this.#dropListings()
    }

    #dropListings(): void {
        this.#listings.clear()
        this.#listed.clear()
    }

    async #text(file: string): Promise<string> {
        const kept = this.#texts.get(file)
        if (kept?.run === this.#run) return (await kept.read).text
        const read = this.#check(file, kept)
        this.#texts.set(file, { read, run: this.#run })
        try {
            return (await read).text
        } catch (error) {
            if (this.#texts.get(file)?.read === read) this.#texts.delete(file)
            throw error
        }
    }

    /** `kept`'s text when its stamp still holds; else the file read now, its stamp taken first. */
    async #check(file: string, kept: KeptText | undefined): Promise<Read> {
        const prior = await kept?.read.catch(() => null)
        const stamp = this.#reader.stamp(file)
        if (prior && prior.stamp !== null && stamp === prior.stamp) return prior
        if (prior && stamp === null) {
            // A host missed the file's `unlink`: no listing is to be trusted, and the analysis runs again.
            this.#epoch += 1
            this.#dropListings()
            throw new VanishedFile(file)
        }
        // A write after the stamp changes it, so the next run reads the file again.
        this.#diskReads += 1
        return { text: await this.#reader.read(file), stamp }
    }
}
