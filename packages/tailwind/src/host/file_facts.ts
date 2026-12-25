/**
 * The facts a read-set entry records about a path (architecture §6), computed the same way when the host records a read
 * and when the session checks it: a file's bytes, a directory's listing, a path's presence, or where a name leads.
 * `null` is absence.
 *
 * The `node:fs` functions are captured when the instance is made: the host records with the functions it had before
 * it wrapped `node:fs`, so its own checks are never recorded.
 */
import fs from 'node:fs'
import path from 'node:path'
import { sha256 } from '@tailwind-x/model'
import type { ReadKind } from '@tailwind-x/model'

export class FileFacts {
    readonly #readFileSync = fs.readFileSync
    readonly #readdirSync = fs.readdirSync
    readonly #statSync = fs.statSync
    readonly #realpathSync = fs.realpathSync
    readonly #readlinkSync = fs.readlinkSync

    /** The digest of the file's bytes; `null` when it cannot be read. */
    content(file: string): string | null {
        try {
            return sha256(this.#readFileSync(file))
        } catch {
            return null
        }
    }

    /** The file's text; `null` when it cannot be read. */
    text(file: string): string | null {
        try {
            return this.#readFileSync(file, 'utf8')
        } catch {
            return null
        }
    }

    /** The digest of a directory's entries (names, `/` after a directory), sorted; `null` when it cannot be listed. */
    listing(dir: string): string | null {
        try {
            const names = this.#readdirSync(dir, { withFileTypes: true }).map(
                (entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name)
            )
            names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
            return sha256(names.join('\n'))
        } catch {
            return null
        }
    }

    /**
     * What a probe (`existsSync`, `stat`, `access`) can see: `file`, `directory`, `other`, or `null` when absent or
     * unusable (a link cycle, a path the user cannot reach), which Node's own resolution passes over the same way.
     */
    presence(target: string): string | null {
        let stats: fs.Stats | undefined
        try {
            stats = this.#statSync(target, { throwIfNoEntry: false })
        } catch {
            return null
        }
        if (stats === undefined) return null
        return stats.isFile()
            ? 'file'
            : stats.isDirectory()
              ? 'directory'
              : 'other'
    }

    /** The path's real path, every link on the way followed; `null` when it does not exist. */
    realOf(target: string): string | null {
        try {
            return this.#realpathSync(target)
        } catch {
            return null
        }
    }

    /**
     * The digest of where `name` leads: its real path relative to its own directory, so a link pointed elsewhere (or a
     * name that became one) changes it while a project moved as a whole does not; for a dangling symlink, the link’s
     * own target string; `null` when it does not exist.
     */
    link(name: string): string | null {
        const real = this.realOf(name)
        if (real !== null)
            return sha256(
                path
                    .relative(path.dirname(name), real)
                    .split(path.sep)
                    .join('/')
            )
        try {
            return sha256(`symlink:${this.#readlinkSync(name)}`)
        } catch {
            return null
        }
    }

    /** The fact a read-set entry of `kind` records about `target` (never `env`). */
    of(kind: Exclude<ReadKind, 'env'>, target: string): string | null {
        if (kind === 'directory') return this.listing(target)
        if (kind === 'exists') return this.presence(target)
        if (kind === 'link') return this.link(target)
        return this.content(target)
    }
}
