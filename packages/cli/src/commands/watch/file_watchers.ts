import { existsSync, type FSWatcher, watch } from 'node:fs'
import path from 'node:path'
import { InputMatcher } from '@tailwind-x/session'

/** What `tx check --watch` watches: files, and directories with the globs that admit a file in them. */
export interface WatchTargets {
    /** Absolute files; each is watched through its directory, so a file replaced on save keeps reporting. */
    readonly files: readonly string[]
    readonly contexts: readonly {
        readonly directory: string
        readonly root: string
        readonly include: readonly string[]
        readonly exclude: readonly string[]
    }[]
}

/**
 * The OS file watchers of a set of targets (Node's `fs.watch`): a file through a watch of its directory filtered by
 * name, a context through a recursive watch of its directory filtered by its globs. `update` re-arms only what changed.
 * A file whose directory does not exist yet (a linked package's index before its first `tx package`) is watched
 * through its nearest existing ancestor: a change there arms the directories created since, and a target file that
 * now exists is reported.
 */
export class FileWatchers {
    readonly #onChange: (file: string) => void
    readonly #watchers = new Map<
        string,
        { readonly watcher: FSWatcher; readonly recursive: boolean }
    >()
    #files = new Set<string>()
    #matcher = new InputMatcher({ files: [], contexts: [] })
    #targets: WatchTargets = { files: [], contexts: [] }
    /** The ancestors armed for a missing directory, each with the target files under it. */
    #climbing = new Map<string, readonly string[]>()

    constructor(onChange: (file: string) => void) {
        this.#onChange = onChange
    }

    update(targets: WatchTargets): void {
        this.#targets = targets
        this.#files = new Set(targets.files.map((file) => path.resolve(file)))
        this.#matcher = new InputMatcher(targets)
        // Directory → whether it is watched recursively (a context's directory is).
        const wanted = new Map<string, boolean>()
        const climbing = new Map<string, string[]>()
        for (const file of this.#files) {
            const directory = path.dirname(file)
            if (existsSync(directory)) {
                wanted.set(directory, false)
                continue
            }
            const ancestor = existingAncestor(directory)
            if (ancestor === null) continue
            if (!wanted.has(ancestor)) wanted.set(ancestor, false)
            climbing.set(ancestor, [...(climbing.get(ancestor) ?? []), file])
        }
        this.#climbing = climbing
        for (const context of targets.contexts) {
            const directory = path.resolve(context.directory)
            const base = existsSync(directory)
                ? directory
                : existingAncestor(directory)
            if (base !== null) wanted.set(base, true)
        }
        for (const [directory, armed] of this.#watchers)
            if (wanted.get(directory) !== armed.recursive) {
                armed.watcher.close()
                this.#watchers.delete(directory)
            }
        for (const [directory, recursive] of wanted)
            if (!this.#watchers.has(directory) && existsSync(directory))
                this.#arm(directory, recursive)
    }

    #arm(directory: string, recursive: boolean): void {
        try {
            const watcher = watch(directory, { recursive }, (_event, name) => {
                if (name === null) return
                const file = path.join(directory, name.toString())
                if (this.#matcher.admits(file)) this.#onChange(file)
                const awaited = this.#climbing.get(directory)
                if (
                    awaited?.some(
                        (target) =>
                            target === file ||
                            target.startsWith(file + path.sep)
                    )
                )
                    this.#climb(awaited)
            })
            watcher.on('error', () => {
                watcher.close()
                this.#watchers.delete(directory)
            })
            this.#watchers.set(directory, { watcher, recursive })
        } catch {
            // A directory removed between the check and the watch is armed again on the next update.
        }
    }

    /** A directory on the way to `awaited` was created: arm what exists now, and report each awaited file that does. */
    #climb(awaited: readonly string[]): void {
        this.update(this.#targets)
        for (const file of awaited) if (existsSync(file)) this.#onChange(file)
    }

    close(): void {
        for (const { watcher } of this.#watchers.values()) watcher.close()
        this.#watchers.clear()
    }
}

/** The nearest existing directory above `directory`, or `null`. */
function existingAncestor(directory: string): string | null {
    for (let current = path.dirname(directory); ;) {
        if (existsSync(current)) return current
        const parent = path.dirname(current)
        if (parent === current) return null
        current = parent
    }
}
