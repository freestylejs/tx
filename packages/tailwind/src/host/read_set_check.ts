/**
 * Whether a host's recorded reads still hold (architecture §6 reload): a module, file, manifest whose bytes changed or
 * appeared or vanished, a directory listing or a probed path's presence that changed, or an environment variable that
 * changed, means the host's module cache is stale and it must respawn.
 *
 * A project stylesheet is not cached by anything that outlives a state: every state load reads it again through
 * Tailwind's `loadStylesheet`, so an edit to one (the entry CSS, an `@import`ed file) reloads the state in the live
 * child, and the child keeps its Level 1 in memory. The Tailwind package's own stylesheets are Level 1's input, so a
 * change there still respawns.
 */
import path from 'node:path'
import { sha256 } from '@tailwind-x/model'
import type { ReadEntry, ReadSet } from '@tailwind-x/model'
import { FileFacts } from './file_facts.ts'
import { hostVariable } from './process.ts'

export interface ReadSetCheck {
    /** The first entry whose change makes the child stale (its current content differs from its digest), or `null`. */
    firstChanged(root: string, readSet: ReadSet): ReadEntry | null
}

/** Whether a changed entry leaves the child's caches valid: a project stylesheet, read again by every state load. */
const reloadsInPlace = (entry: ReadEntry): boolean =>
    entry.kind === 'stylesheet' && entry.scope === 'user'

export class FileReadSetCheck implements ReadSetCheck {
    readonly #env: NodeJS.ProcessEnv
    readonly #facts = new FileFacts()
    readonly #everyRead: boolean

    /**
     * `env`: the session's environment; a variable read is checked against it as a host spawned now is given it
     * (`hostVariable`), since the host records each variable as it was spawned with it. `everyRead`: a project
     * stylesheet's change counts too. A host's caches survive one; a state's identity (what the state read) does
     * not, so a check of whether a loaded state is still the one on disk sets it.
     */
    constructor(
        env: NodeJS.ProcessEnv = process.env,
        options: { readonly everyRead?: boolean } = {}
    ) {
        this.#env = env
        this.#everyRead = options.everyRead === true
    }

    firstChanged(root: string, readSet: ReadSet): ReadEntry | null {
        for (const entry of readSet.entries)
            if (
                (this.#everyRead || !reloadsInPlace(entry)) &&
                this.#current(root, entry) !== entry.digest
            )
                return entry
        return null
    }

    #current(root: string, entry: ReadEntry): string | null {
        if (entry.kind === 'env') {
            const value = hostVariable(this.#env, entry.path)
            return value === undefined ? null : sha256(value)
        }
        const target = path.resolve(root, entry.path)
        if (
            entry.digest === null &&
            entry.kind !== 'exists' &&
            entry.kind !== 'link' &&
            this.#facts.presence(target) === null
        )
            return null
        return this.#facts.of(entry.kind, target)
    }
}
