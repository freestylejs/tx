import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
    hashObject,
    type RecordType,
    storeFilePayload,
    storeFileText,
    TxError,
} from '@tailwind-x/model'

/**
 * The knowledge store (architecture §7): records of derived knowledge under
 * `<project root>/node_modules/.cache/tailwind-x/`, created on demand, with no
 * setting. Each record is format 1, written through its record type's codec
 * and read through its validator, and named by the digest of its key. A key
 * holds every input of the record and TX's code version, so a hit is the same
 * pure function of the same digests and the store is never wrong.
 */

/** The store directory, relative to the project root. */
export const STORE_DIRECTORY = path.join('node_modules', '.cache', 'tailwind-x')

/** The store's bound; the least recently used records go first. */
export const STORE_LIMIT_BYTES = 64 * 1024 * 1024

/**
 * `read-write` for builds and dev sessions; `read-only` for `tx check`, which
 * reads hits and writes, touches, deletes and creates nothing; `bypass` for
 * `--no-cache`, which neither reads nor writes.
 */
export type StoreMode = 'read-write' | 'read-only' | 'bypass'

/** The store port the pipeline depends on. */
export interface KnowledgeStore {
    /** Whether `write` stores anything (`read-write`): what a build learned is kept only then. */
    readonly writable: boolean
    /** The record of `key`, or `undefined` on a miss (absent, corrupt, of another key or format). */
    read<T>(type: RecordType<T>, key: unknown): Promise<T | undefined>
    /** Stores the record of `key`; a no-op unless the store is `read-write`. */
    write<T>(type: RecordType<T>, key: unknown, value: T): Promise<void>
    /**
     * Where the record of `key` lives, for a record another process reads and writes by path (the user-code host's
     * Level 1). `staged` is a fresh path to write the record to, `null` unless the store is `read-write`. A bypassed
     * store touches nothing: it gives the key's digest (Level 1's evidence digest, architecture §4.3, so `--no-cache` names
     * the same knowledge as a stored hit) with `exists: false` and no staged path.
     */
    locate(type: RecordType<unknown>, key: unknown): Promise<StoredLocation>
    /** Makes a record file written to `staged` the record of `key`, atomically; a no-op unless `read-write`. */
    adopt(
        type: RecordType<unknown>,
        key: unknown,
        staged: string
    ): Promise<void>
    /** Marks the record of `key` used, after another process read it. */
    touch(type: RecordType<unknown>, key: unknown): Promise<void>
    /** Deletes the record of `key`, which another process found corrupt. */
    discard(type: RecordType<unknown>, key: unknown): Promise<void>
}

/** A record's file for another process: written as `storeFileText(digest, payload)`. */
export interface StoredLocation {
    readonly file: string
    /** The key digest the file's header carries. */
    readonly digest: string
    readonly exists: boolean
    readonly staged: string | null
}

const codeOf = (error: unknown): string | undefined =>
    (error as NodeJS.ErrnoException | undefined)?.code

const reasonOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

export class FileKnowledgeStore implements KnowledgeStore {
    readonly directory: string
    readonly #root: string
    readonly #mode: StoreMode
    readonly #codeVersion: string
    readonly #limit: number
    #checked = false

    /**
     * @param codeVersion the digest of TX's own code: a change of code version
     *   gives a miss for every record.
     */
    constructor(
        root: string,
        mode: StoreMode,
        codeVersion: string,
        limit = STORE_LIMIT_BYTES
    ) {
        this.directory = path.join(root, STORE_DIRECTORY)
        this.#root = root
        this.#mode = mode
        this.#codeVersion = codeVersion
        this.#limit = limit
    }

    /** The digest a record of `type` and `key` is named by. */
    digestOf(type: RecordType<unknown>, key: unknown): string {
        return hashObject({
            record: type.name,
            format: type.format,
            code: this.#codeVersion,
            key,
        })
    }

    #fileOf(type: RecordType<unknown>, digest: string): string {
        return path.join(
            this.directory,
            `${type.name}.${digest.slice('sha256:'.length)}.json`
        )
    }

    get writable(): boolean {
        return this.#mode === 'read-write'
    }

    /**
     * The same store for a query that commits nothing (`propose`, session reference D "Peek"): a hit is read without
     * touching recency, a malformed record is a miss left in place, and nothing is written, deleted or created.
     */
    peek(): FileKnowledgeStore {
        return new FileKnowledgeStore(
            this.#root,
            this.#mode === 'bypass' ? 'bypass' : 'read-only',
            this.#codeVersion,
            this.#limit
        )
    }

    async read<T>(type: RecordType<T>, key: unknown): Promise<T | undefined> {
        if (this.#mode === 'bypass') return undefined
        if (!(await this.#directoryExists())) return undefined
        const digest = this.digestOf(type, key)
        const file = this.#fileOf(type, digest)
        let text: string
        try {
            const stat = await fs.lstat(file)
            if (!stat.isFile()) throw this.#failure(file, 'is not a file')
            text = await fs.readFile(file, 'utf8')
        } catch (error) {
            if (error instanceof TxError) throw error
            if (codeOf(error) === 'ENOENT') return undefined
            throw this.#failure(file, `failed: ${reasonOf(error)}`)
        }
        const value = this.#decode(type, digest, text)
        if (value === undefined) {
            await this.#remove(file)
            return undefined
        }
        await this.#touch(file)
        return value
    }

    async write<T>(type: RecordType<T>, key: unknown, value: T): Promise<void> {
        if (this.#mode !== 'read-write') return
        const digest = this.digestOf(type, key)
        const file = this.#fileOf(type, digest)
        // A value this code built (`encodeTrusted`); the payload digest authenticates it for `decodeVerified`.
        const text = storeFileText(digest, type.encodeTrusted(value))
        await this.#ensureDirectory()
        const staged = this.#stagedOf(file)
        try {
            await fs.writeFile(staged, text, { flag: 'wx' })
        } catch (error) {
            await fs.rm(staged, { force: true }).catch(() => undefined)
            throw this.#failure(file, `failed: ${reasonOf(error)}`)
        }
        await this.#install(staged, file)
    }

    async locate(
        type: RecordType<unknown>,
        key: unknown
    ): Promise<StoredLocation> {
        const digest = this.digestOf(type, key)
        const file = this.#fileOf(type, digest)
        if (this.#mode === 'bypass')
            return { file, digest, exists: false, staged: null }
        let exists = false
        if (await this.#directoryExists())
            try {
                const stat = await fs.lstat(file)
                if (!stat.isFile()) throw this.#failure(file, 'is not a file')
                exists = true
            } catch (error) {
                if (error instanceof TxError) throw error
                if (codeOf(error) !== 'ENOENT')
                    throw this.#failure(file, `failed: ${reasonOf(error)}`)
            }
        if (this.#mode !== 'read-write')
            return { file, digest, exists, staged: null }
        await this.#ensureDirectory()
        return { file, digest, exists, staged: this.#stagedOf(file) }
    }

    async adopt(
        type: RecordType<unknown>,
        key: unknown,
        staged: string
    ): Promise<void> {
        if (this.#mode !== 'read-write') {
            await fs.rm(staged, { force: true }).catch(() => undefined)
            return
        }
        await this.#install(
            staged,
            this.#fileOf(type, this.digestOf(type, key))
        )
    }

    async touch(type: RecordType<unknown>, key: unknown): Promise<void> {
        await this.#touch(this.#fileOf(type, this.digestOf(type, key)))
    }

    async discard(type: RecordType<unknown>, key: unknown): Promise<void> {
        await this.#remove(this.#fileOf(type, this.digestOf(type, key)))
    }

    #stagedOf(file: string): string {
        return `${file}.${randomBytes(6).toString('hex')}.tmp`
    }

    /** Renames a staged record file over `file`, then evicts. */
    async #install(staged: string, file: string): Promise<void> {
        try {
            await fs.rename(staged, file)
        } catch (error) {
            await fs.rm(staged, { force: true }).catch(() => undefined)
            throw this.#failure(file, `failed: ${reasonOf(error)}`)
        }
        await this.#evict(file)
    }

    /**
     * The record's value, or `undefined` for a corrupt, truncated or mismatched record. Its key digest names TX's code
     * version and its payload digest authenticates the bytes, so a match is this code's own `encode` output and the
     * schema is not run again (architecture §7).
     */
    #decode<T>(
        type: RecordType<T>,
        digest: string,
        text: string
    ): T | undefined {
        const payload = storeFilePayload(text, digest)
        if (payload === undefined) return undefined
        try {
            return type.decodeVerified(payload)
        } catch {
            return undefined
        }
    }

    /** Whether the store directory exists; a symlink or a non-directory there is TX0004. */
    async #directoryExists(): Promise<boolean> {
        if (this.#checked) return true
        try {
            const stat = await fs.lstat(this.directory)
            if (stat.isSymbolicLink())
                throw this.#failure(this.directory, 'is a symbolic link')
            if (!stat.isDirectory())
                throw this.#failure(this.directory, 'is not a directory')
            this.#checked = true
            return true
        } catch (error) {
            if (error instanceof TxError) throw error
            if (codeOf(error) === 'ENOENT') return false
            throw this.#failure(this.directory, `failed: ${reasonOf(error)}`)
        }
    }

    async #ensureDirectory(): Promise<void> {
        if (await this.#directoryExists()) return
        try {
            await fs.mkdir(this.directory, { recursive: true })
        } catch (error) {
            throw this.#failure(this.directory, `failed: ${reasonOf(error)}`)
        }
        this.#checked = false
        await this.#directoryExists()
    }

    /** Marks a hit as recently used; a read-only store changes nothing. */
    async #touch(file: string): Promise<void> {
        if (this.#mode !== 'read-write') return
        const now = new Date()
        await fs.utimes(file, now, now).catch((error: unknown) => {
            if (codeOf(error) !== 'ENOENT')
                throw this.#failure(file, `failed: ${reasonOf(error)}`)
        })
    }

    async #remove(file: string): Promise<void> {
        if (this.#mode !== 'read-write') return
        await fs.rm(file, { force: true }).catch((error: unknown) => {
            throw this.#failure(file, `failed: ${reasonOf(error)}`)
        })
    }

    /** Deletes the least recently used records until the store is within its bound; `keep` stays. */
    async #evict(keep: string): Promise<void> {
        let names: string[]
        try {
            names = await fs.readdir(this.directory)
        } catch (error) {
            throw this.#failure(this.directory, `failed: ${reasonOf(error)}`)
        }
        const records = await Promise.all(
            names.map(async (name) => {
                const file = path.join(this.directory, name)
                const stat = await fs.lstat(file).catch(() => null)
                return stat?.isFile()
                    ? { file, size: stat.size, used: stat.mtimeMs }
                    : null
            })
        )
        const present = records.filter((record) => record !== null)
        let total = present.reduce((sum, record) => sum + record.size, 0)
        if (total <= this.#limit) return
        present.sort((left, right) => left.used - right.used)
        for (const record of present) {
            if (total <= this.#limit) break
            if (record.file === keep) continue
            await this.#remove(record.file)
            total -= record.size
        }
    }

    /** TX0004 naming the store directory: anything but a plain miss (I/O, permission, symlink, a file in its place). */
    #failure(at: string, reason: string): TxError {
        const what = path.relative(this.directory, at) || 'the directory'
        return new TxError(
            'TX0004',
            `the knowledge store ${this.directory} cannot be used: ${what} ${reason}`,
            {
                details: { directory: this.directory, path: at },
                suggestedResolution: `Make ${this.directory} a writable directory (delete what is there to start empty), or run with --no-cache.`,
            }
        )
    }
}
