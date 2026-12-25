import {
    AsyncLocalStorage,
    createHook,
    executionAsyncId,
} from 'node:async_hooks'
import path from 'node:path'
import { ModuleFrames } from './module_frames.ts'

interface ImportScope {
    active: boolean
    readonly fallback: string | null
    readonly owners: Map<number, string>
}

/** Carries the evaluating module's ownership across its async initializers. */
export class ImportReads {
    readonly #scopes = new AsyncLocalStorage<ImportScope>()
    readonly #frames = new ModuleFrames()
    /** The library's directory (Tailwind's), with a trailing separator: `callers` stops at its code. */
    #boundary: string | null = null

    constructor() {
        createHook({
            init: (id, _type, trigger) => {
                const scope = this.#scopes.getStore()
                if (!scope?.active) return
                const owner =
                    this.#module() ??
                    scope.owners.get(executionAsyncId()) ??
                    scope.owners.get(trigger) ??
                    scope.fallback
                if (owner !== null) scope.owners.set(id, owner)
            },
        }).enable()
    }

    module(file: string): void {
        this.#frames.record(file)
    }

    /** The library whose code calls the modules that read while a request runs (Tailwind calling a plugin). */
    library(dir: string): void {
        this.#boundary = dir + path.sep
    }

    /**
     * Outside an import (a request running: a plugin's matcher), the recorded modules whose code is on the stack, up to
     * the library's: the reader, and the modules it reads through. Inside one, none: the import owns its reads.
     */
    callers(): readonly string[] {
        if (this.#scopes.getStore()?.active) return []
        return this.#frames.callers(this.#boundary)
    }

    async run<T>(unit: string, load: () => Promise<T>): Promise<T> {
        const scope: ImportScope = {
            active: true,
            fallback: path.isAbsolute(unit) ? unit : null,
            owners: new Map(),
        }
        try {
            return await this.#scopes.run(scope, load)
        } finally {
            scope.active = false
            scope.owners.clear()
        }
    }

    reader(): string | null {
        const scope = this.#scopes.getStore()
        if (!scope?.active) return null
        return (
            this.#module() ??
            scope.owners.get(executionAsyncId()) ??
            scope.fallback
        )
    }

    #module(): string | null {
        return this.#frames.current()
    }
}
