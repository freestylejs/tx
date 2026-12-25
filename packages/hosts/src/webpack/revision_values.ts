import { sha256 } from '@tailwind-x/model'
import type { Compilation, Compiler } from 'webpack'
import type { HostEntryRevision, HostSessionRevision } from '../session_port.ts'

/**
 * Webpack already tracks a module's own bytes. Its other input is the committed
 * program: the residual edits, runtime references and resolved imports, or the
 * entry's complete CSS. Native value dependencies compare these inputs before
 * a cached module is reused, including across config replacement and undo.
 */
export class RevisionValues {
    readonly #entries = new WeakMap<
        HostEntryRevision,
        ReadonlyMap<string, string>
    >()
    readonly #revisions = new WeakMap<
        HostSessionRevision,
        ReadonlyMap<string, string>
    >()
    readonly #files = new WeakMap<Compiler, Set<string>>()
    readonly #libraryFiles = new WeakMap<Compiler, Map<string, string>>()
    #of(entry: HostEntryRevision): ReadonlyMap<string, string> {
        const known = this.#entries.get(entry)
        if (known !== undefined) return known
        const values = new Map<string, string>()
        for (const [file, program] of entry.program.files)
            values.set(
                file,
                sha256(
                    JSON.stringify([
                        program.edits,
                        program.runtime,
                        [...(entry.links.get(file) ?? [])],
                    ])
                )
            )
        values.set(entry.spec.css, sha256(entry.css))
        this.#entries.set(entry, values)
        return values
    }

    follow(
        compiler: Compiler,
        compilation: Compilation,
        bridge: string,
        revision: HostSessionRevision | null,
        libraryVersion: (packageName: string) => string
    ): void {
        const values =
            revision === null
                ? new Map<string, string>()
                : this.#valuesOf(revision)

        let files = this.#files.get(compiler)
        if (files === undefined) {
            files = new Set()
            this.#files.set(compiler, files)
        }
        const tracked = files
        const keyOf = (file: string) => `tailwind-x:${bridge}:${file}`
        const versionOf = (file: string) => values.get(file) ?? 'raw'
        for (const file of tracked)
            compilation.valueCacheVersions.set(keyOf(file), versionOf(file))
        for (const [file, packageName] of this.#libraryFiles.get(compiler) ??
            [])
            compilation.valueCacheVersions.set(
                this.#libraryKey(bridge, file, packageName),
                libraryVersion(packageName)
            )

        compiler.webpack.NormalModule.getCompilationHooks(
            compilation
        ).loader.tap('TailwindXWebpackPlugin', (_context, module) => {
            if (
                !module.loaders.some(
                    ({ options }) =>
                        options !== null &&
                        options !== undefined &&
                        typeof options !== 'string' &&
                        options.bridge === bridge
                )
            )
                return
            // The loader runner sets resourcePath only after this hook.
            const file = module.resourceResolveData?.path ?? module.resource
            if (typeof file !== 'string') return
            const key = keyOf(file)
            const version = versionOf(file)
            tracked.add(file)
            compilation.valueCacheVersions.set(key, version)
            const info = module.buildInfo
            if (info === undefined) return
            const dependencies: unknown = info.valueDependencies
            if (dependencies instanceof Map) dependencies.set(key, version)
            else info.valueDependencies = new Map([[key, version]])
        })
    }

    /** Tracks a marked CSS resource and returns the native dependency for the revision its loader observed. */
    trackLibrary(
        compiler: Compiler,
        bridge: string,
        file: string,
        packageName: string,
        version: string
    ): { key: string; version: string; previousKey: string | null } {
        let files = this.#libraryFiles.get(compiler)
        if (files === undefined) {
            files = new Map()
            this.#libraryFiles.set(compiler, files)
        }
        const previous = files.get(file)
        files.set(file, packageName)
        return {
            key: this.#libraryKey(bridge, file, packageName),
            version,
            previousKey:
                previous === undefined || previous === packageName
                    ? null
                    : this.#libraryKey(bridge, file, previous),
        }
    }

    /** Stops treating an unmarked resource as a package decision and returns its former dependency key. */
    forgetLibrary(
        compiler: Compiler,
        bridge: string,
        file: string
    ): string | null {
        const files = this.#libraryFiles.get(compiler)
        if (files === undefined) return null
        const previous = files.get(file)
        if (previous === undefined) return null
        files.delete(file)
        return this.#libraryKey(bridge, file, previous)
    }

    #libraryKey(bridge: string, file: string, packageName: string): string {
        return `tailwind-x:library:${bridge}:${packageName}:${file}`
    }

    /** Builds the committed file-value index once; compilations only look up tracked resources. */
    #valuesOf(revision: HostSessionRevision): ReadonlyMap<string, string> {
        const known = this.#revisions.get(revision)
        if (known !== undefined) return known
        const values = new Map<string, string>()
        for (const entry of revision.entries.values())
            for (const [file, value] of this.#of(entry))
                if (!values.has(file)) values.set(file, value)
        this.#revisions.set(revision, values)
        return values
    }
}
