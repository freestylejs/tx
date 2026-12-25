import fs from 'node:fs'

/**
 * A set of files named by absolute paths, matched by the file and not by its name: a symbolic link and its target are
 * one file. The names are resolved the first time a file is not one of them by name: a name that resolved to itself
 * is checked by that real path from then on; a name that resolved elsewhere (a link, or a path through a linked
 * directory) is resolved again at each check, so a link retargeted since is followed.
 */
export class FileIdentity {
    readonly #names: ReadonlySet<string>
    #resolved: {
        readonly real: ReadonlySet<string>
        readonly links: ReadonlyMap<string, string>
    } | null = null

    constructor(names: Iterable<string>) {
        this.#names = new Set(names)
    }

    /** Whether `file`, under any of its names, is one of these files. */
    includes(file: string): boolean {
        if (this.#names.has(file)) return true
        const { real, links } = this.#resolve()
        const target = realFile(file)
        if (real.has(target)) return true
        for (const link of links.keys())
            if (realFile(link) === target) return true
        return false
    }

    /** The lookup names and physical targets at observation time. A revision retains these names until replaced;
     * a missing file retains its lookup name. Unlike includes(), this does not follow a later retarget. */
    recordedNames(): readonly string[] {
        return [...new Set([...this.#names, ...this.#resolve().links.values()])]
    }

    #resolve() {
        if (this.#resolved === null) {
            const real = new Set<string>()
            const links = new Map<string, string>()
            for (const name of this.#names) {
                const target = realFile(name)
                if (target === name) real.add(name)
                else links.set(name, target)
            }
            this.#resolved = { real, links }
        }
        return this.#resolved
    }
}

/**
 * A proposal's bytes by file (session reference C): keyed by each update's real path and the path as written, read by
 * any name of the file, so an entry that reads it through a symbolic link, or a link's target, reads the proposed bytes.
 * The real path's bytes win: every update sets them, so a batch that names one file twice, under two of its names,
 * reads as the last update, as its `apply` writes it.
 */
export class FileOverlay extends Map<string, string> {
    readonly #real = new Map<string, string>()

    override get(file: string): string | undefined {
        if (this.size === 0) return undefined
        return super.get(this.#realOf(file)) ?? super.get(file)
    }

    override has(file: string): boolean {
        return (
            this.size > 0 && (super.has(this.#realOf(file)) || super.has(file))
        )
    }

    /**
     * Whether a name this overlay was read under points at another file now than when it was read (a link retargeted
     * while a proposal ran), where either file is one the batch updates: what was read under that name is not what it
     * reads now.
     */
    moved(): boolean {
        for (const [name, real] of this.#real) {
            const now = realFile(name)
            if (now !== real && (super.has(real) || super.has(now))) return true
        }
        return false
    }

    #realOf(file: string): string {
        let real = this.#real.get(file)
        if (real === undefined) {
            real = realFile(file)
            this.#real.set(file, real)
        }
        return real
    }
}

/** `file` with every symbolic link resolved; `file` itself when it does not resolve (it is absent). */
export function realFile(file: string): string {
    try {
        return fs.realpathSync.native(file)
    } catch {
        return file
    }
}
