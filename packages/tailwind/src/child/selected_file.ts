/**
 * What a read selected, in a form that holds wherever the project and its install sit (architecture §7: the summary covers
 * the project's reads by content, without paths). A file of an installed package is named from the last
 * `node_modules` of its real path on (`node_modules/<package>/<path in it>`), whether the project links the package,
 * inherits it from an ancestor or a store holds it. Any other file is named relative to the project root, as the root
 * is given or its real path, whichever holds the file.
 */
import fs from 'node:fs'
import path from 'node:path'

export class SelectedFiles {
    /** The project root's real path, then the root as given. */
    readonly #roots: readonly string[]

    constructor(root: string | null) {
        if (root === null) {
            this.#roots = []
            return
        }
        let real = root
        try {
            real = fs.realpathSync(root)
        } catch {
            // a root that cannot be resolved is named as given
        }
        this.#roots = real === root ? [root] : [real, root]
    }

    /** The location-free name of `file`, a real path (or, for a file that does not exist, the path looked up). */
    of(file: string): string {
        const parts = file.split(path.sep)
        const last = parts.lastIndexOf('node_modules')
        if (last !== -1) return parts.slice(last).join('/')
        const relatives = this.#roots.map((root) => path.relative(root, file))
        const named =
            relatives.find((relative) => !escapes(relative)) ??
            relatives[0] ??
            file
        return named.split(path.sep).join('/')
    }
}

function escapes(relative: string): boolean {
    return (
        path.isAbsolute(relative) ||
        relative === '..' ||
        relative.startsWith(`..${path.sep}`)
    )
}
