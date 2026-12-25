import fs from 'node:fs'
import type { TxWatchPlan } from '@tailwind-x/session'
import type { PlatformPath } from '../requests.ts'

/** What the plan watch uses of Vite's file watcher (chokidar): it adds paths, and stops watching them. */
export interface PathWatcher {
    add(paths: string[]): unknown
    unwatch(paths: string[]): unknown
}

/**
 * The session's watch plan on Vite's watcher (session reference §14 Live). Vite watches its root (less `node_modules`
 * and its other ignored paths) and the modules it loads; a planned file outside the root (a workspace-linked package's
 * index, a config or an `@import`ed stylesheet beside the app) and a planned context directory outside it (an
 * `@source` root in a sibling directory, whose first file TX refuses: TX0004) would never produce an event. Each
 * committed revision's plan is followed, and what it names outside the root is added. A context directory that holds
 * the root is not: it adds only files inside the root, which Vite watches, and watching it would watch the workspace
 * around the app; a file created outside the root in it is refused by the next build or start.
 *
 * A planned file whose directory does not exist yet (a linked library's index before its first `tx package`, with no
 * `dist/`) is also watched through the first missing directory on its path. The watcher follows a missing path only
 * by its name in the nearest directory that exists, so it would see `dist/tx/app.txm` appear there but never `dist/`
 * around it. Once that directory appears the watcher reads it, and each file written into it produces an event.
 *
 * Only a file is unwatched again. The watcher unwatches a path by ignoring it and everything under it, so unwatching a
 * directory would also silence what is still watched there: a module Vite holds, a file the plan still names.
 * A directory this watch added (a context, a missing file's first missing directory) stays watched; an event there
 * that no plan names costs one apply. A file that leaves the plan is unwatched unless Vite holds it as a module, or it
 * lies in a directory this watch added.
 */
export class PlanWatch {
    readonly #watcher: PathWatcher
    /** The root as the session names files, with a trailing separator. */
    readonly #root: string
    readonly #platform: PlatformPath
    /** Whether Vite holds the file as a module (its own watch); such a file is never unwatched. */
    readonly #held: (file: string) => boolean
    /** The planned files outside the root this watch added and still watches. */
    #files = new Set<string>()
    /** The directories this watch added (contexts, missing files' first missing directories), each with a trailing separator: never unwatched. */
    readonly #directories = new Map<string, string>()
    readonly #exists: (path: string) => boolean

    constructor(
        watcher: PathWatcher,
        root: string,
        platform: PlatformPath,
        held: (file: string) => boolean,
        exists: (path: string) => boolean = fs.existsSync
    ) {
        this.#watcher = watcher
        this.#platform = platform
        this.#root = this.#withSeparator(root)
        this.#held = held
        this.#exists = exists
    }

    /** Watches what `plan` names outside the root, and unwatches the files an earlier plan named and this one does not. */
    follow(plan: TxWatchPlan): void {
        const files = new Set<string>(
            plan.files.filter((file) => this.#outside(file))
        )
        const added = [...files].filter((file) => !this.#files.has(file))
        const directories: string[] = []
        const watchDirectory = (directory: string) => {
            if (this.#holdsRoot(directory) || this.#directories.has(directory))
                return
            this.#directories.set(directory, this.#withSeparator(directory))
            directories.push(directory)
        }
        for (const file of added) {
            const missing = this.#firstMissing(file)
            if (missing !== null) watchDirectory(missing)
        }
        for (const { directory } of plan.contexts)
            if (this.#outside(directory)) watchDirectory(directory)
        added.push(...directories)
        const removed = [...this.#files].filter(
            (file) =>
                !files.has(file) &&
                !this.#held(file) &&
                !this.#inDirectory(file)
        )
        if (added.length > 0) this.#watcher.add(added)
        if (removed.length > 0) this.#watcher.unwatch(removed)
        this.#files = files
    }

    /** The first directory on `file`'s path that does not exist, below the nearest that does; `null` when its own does. */
    #firstMissing(file: string): string | null {
        let missing: string | null = null
        let directory = this.#platform.dirname(file)
        while (!this.#exists(directory)) {
            missing = directory
            const parent = this.#platform.dirname(directory)
            if (parent === directory) break
            directory = parent
        }
        return missing
    }

    #outside(path: string): boolean {
        return !this.#withSeparator(path).startsWith(this.#root)
    }

    #holdsRoot(directory: string): boolean {
        return this.#root.startsWith(this.#withSeparator(directory))
    }

    #inDirectory(file: string): boolean {
        const resolved = this.#platform.resolve(file)
        for (const directory of this.#directories.values())
            if (resolved.startsWith(directory)) return true
        return false
    }

    #withSeparator(path: string): string {
        const resolved = this.#platform.resolve(path)
        return resolved.endsWith(this.#platform.sep)
            ? resolved
            : resolved + this.#platform.sep
    }
}
