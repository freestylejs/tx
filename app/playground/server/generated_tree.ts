// The `.tx/` tree of a project as the engine wrote it, for the editor and the
// Types tab. Only declarations are read; the engine's own caches
// (`.tx/.internal`) are not part of the tree.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { FileMap } from '../shared/protocol.ts'

const OWN_STATE = '.internal'

export class GeneratedTree {
    readonly #root: string
    #digest = ''

    constructor(root: string) {
        this.#root = root
    }

    /** Every file of `.tx/`, keyed by its project-relative path. */
    read(): FileMap {
        const files: Record<string, string> = {}
        const walk = (relative: string) => {
            for (const entry of readdirSync(path.join(this.#root, relative), {
                withFileTypes: true,
            })) {
                const next = `${relative}/${entry.name}`
                if (entry.isDirectory()) {
                    if (entry.name !== OWN_STATE) walk(next)
                } else {
                    files[next] = readFileSync(
                        path.join(this.#root, next),
                        'utf8'
                    )
                }
            }
        }
        if (existsSync(path.join(this.#root, '.tx'))) walk('.tx')
        return files
    }

    /** The tree when it differs from the one last returned here, else `null`. */
    changed(): FileMap | null {
        const files = this.read()
        const hash = createHash('sha256')
        for (const file of Object.keys(files).sort())
            hash.update(`${file}\0${files[file]}\0`)
        const digest = hash.digest('hex')
        if (digest === this.#digest) return null
        this.#digest = digest
        return files
    }
}
