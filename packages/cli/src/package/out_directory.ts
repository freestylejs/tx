import fs from 'node:fs/promises'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'

const inside = (root: string, file: string): boolean => {
    const relative = path.relative(root, file)
    return (
        relative === '' ||
        (relative !== '..' &&
            !relative.startsWith(`..${path.sep}`) &&
            !path.isAbsolute(relative))
    )
}

/** The deepest existing path at or above `file`. */
async function existingAncestor(file: string): Promise<string> {
    for (let current = file; ; current = path.dirname(current)) {
        try {
            await fs.lstat(current)
            return current
        } catch {
            if (path.dirname(current) === current) return current
        }
    }
}

/**
 * A path the user gave (a package target's out-dir, `privateKeyFile`), resolved against the project root and contained in it,
 * lexically and through every symbolic link on its way: TX0004 otherwise.
 */
export async function containedPath(
    root: string,
    requested: string,
    key: string
): Promise<string> {
    const target = path.resolve(root, requested)
    if (!inside(root, target))
        throw new TxError(
            'TX0004',
            `${key} ${requested} is outside the project root`,
            {
                details: { key, path: target },
                suggestedResolution: `Give ${key} a path inside the project.`,
            }
        )
    const realRoot = await fs.realpath(root)
    const ancestor = await existingAncestor(target)
    const real = path.join(
        await fs.realpath(ancestor),
        path.relative(ancestor, target)
    )
    if (!inside(realRoot, real))
        throw new TxError(
            'TX0004',
            `${key} ${requested} leaves the project through a symbolic link (to ${real})`,
            {
                details: { key, path: target },
                suggestedResolution: `Give ${key} a path whose directories are inside the project, not links out of it.`,
            }
        )
    return target
}

/**
 * A package target's out-dir (`package.linked`, `package.precompiled`), contained in the project (integrations guide
 * "Generated project environment"): relative to the project root, inside it lexically and through every symbolic link
 * on its way. An escape is TX0004 before anything is written; `key` names the config field in it.
 */
export class OutDirectory {
    readonly root: string
    /** The out-dir, absolute. */
    readonly path: string
    /** The config key that names it. */
    readonly key: string

    private constructor(root: string, directory: string, key: string) {
        this.root = root
        this.path = directory
        this.key = key
    }

    static async resolve(
        root: string,
        requested: string,
        key: string
    ): Promise<OutDirectory> {
        return new OutDirectory(
            root,
            await containedPath(root, requested, key),
            key
        )
    }

    /** A path in the out-dir, absolute, from a `/`-separated relative one. */
    file(relative: string): string {
        return path.join(this.path, ...relative.split('/'))
    }

    /**
     * Every file under an owned subtree (`/`-separated, relative to the out-dir), or none when it does not exist. An
     * owned directory that is a symbolic link is TX0004: replacing its contents would write through the link.
     */
    async ownedFiles(subtree: string): Promise<string[]> {
        const directory = this.file(subtree)
        let stat
        try {
            stat = await fs.lstat(directory)
        } catch {
            return []
        }
        if (stat.isSymbolicLink() || !stat.isDirectory())
            throw new TxError(
                'TX0004',
                `${path.relative(this.root, directory)} is ${stat.isSymbolicLink() ? 'a symbolic link' : 'not a directory'}; tx package replaces that directory's files`,
                {
                    details: { key: this.key, path: directory },
                    suggestedResolution: `Remove ${path.relative(this.root, directory)} and run tx package again.`,
                }
            )
        const files: string[] = []
        const walk = async (current: string, prefix: string) => {
            const items = await fs.readdir(current, { withFileTypes: true })
            for (const item of items) {
                const relative = `${prefix}/${item.name}`
                if (item.isDirectory())
                    await walk(path.join(current, item.name), relative)
                else files.push(relative)
            }
        }
        await walk(directory, subtree)
        return files
    }
}
