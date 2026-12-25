import fs from 'node:fs'
import path from 'node:path'
import { compareUtf8, sha256, type TxConfigInput } from '@tailwind-x/model'
import type { FileChange } from '@tailwind-x/session'
import { LibraryCss, type LinkedPackage } from '../library_css.ts'
import type {
    HostEntryRevision,
    HostSession,
    HostSessionFactory,
    HostSessionRevision,
} from '../session_port.ts'
import { fileEventsOf } from './file_events.ts'
import {
    type LoadedLibraryCss,
    type LoadedSource,
    type LoadedStylesheet,
    type LoaderBridge,
    registerBridge,
} from './loader_bridge.ts'

export interface TxWebpackOptions {
    /** A config object (as `defineConfig` returns) or a config-file path, relative to `root`. */
    readonly config: string | TxConfigInput
    /** Per entry: files that replace its `include` patterns. */
    readonly sourceFiles?: Readonly<Record<string, readonly string[]>>
    /** The project root; default webpack's `context`. */
    readonly root?: string
}

/** Webpack's watch report for one compilation: the paths modified and removed since the last one. */
export interface WatchReport {
    readonly modified: Iterable<string> | undefined
    readonly removed: Iterable<string> | undefined
}

/** The package input a marked CSS module's loader decision observed. */
export interface LibraryCssValue {
    readonly packageName: string
    readonly value: string
}

interface LibraryIndex {
    readonly linked: ReadonlyMap<string, readonly LinkedPackage[]>
    readonly entryIds: string
    readonly packages: ReadonlyMap<string, readonly [string, string[]][]>
    readonly values: Map<string, string>
}

let hosts = 0

/**
 * The session behind one webpack plugin (or every compiler of one Next.js config): started by the first compilation
 * that needs it and disposed when the last compiler holding it is done. A one-shot `run` reads the project from disk;
 * under watch, each compilation's report is applied as file events. A failed revision keeps the committed one, and the
 * failure is the compilation's error. The loaders reach it as a `LoaderBridge`.
 */
export class WebpackSessionHost implements LoaderBridge {
    /** The loaders' option naming this host in the bridge registry. */
    readonly id = `${process.pid}.${++hosts}`
    readonly #options: TxWebpackOptions
    readonly #start: HostSessionFactory
    readonly #holders = new Set<object>()
    #root: string | null = null
    #report: (error: unknown) => void = () => {}
    #session: Promise<HostSession> | null = null
    #started: HostSession | null = null
    #unregister: (() => void) | null = null
    #failure: unknown = null
    #cssEntries = new Set<string>()
    readonly #libraryIndexes = new WeakMap<HostSessionRevision, LibraryIndex>()
    readonly #libraryValues = new Map<string, LibraryCssValue>()

    /** The configured identities, before Webpack classifies resources by extension. */
    isEntryCss(file: string): boolean {
        return this.#cssEntries.has(file)
    }
    /** Each file's state when its last event was applied: Next's compilers each report the same edit. */
    readonly #applied = new Map<string, string>()

    constructor(options: TxWebpackOptions, start: HostSessionFactory) {
        this.#options = options
        this.#start = start
    }

    /** The project root (the first compiler's context, unless the options name one) and where watch-time errors go. */
    locate(context: string, report: (error: unknown) => void): void {
        this.#root ??= path.resolve(context, this.#options.root ?? '.')
        this.#report = report
    }

    get root(): string {
        return this.#root ?? path.resolve(this.#options.root ?? '.')
    }

    /** The last compilation's failure, or `null` when its revision committed. */
    get failure(): unknown {
        return this.#failure
    }

    /** The started session, `null` before the first compilation and after the last holder is done. */
    get session(): HostSession | null {
        return this.#started
    }

    /**
     * Before a compilation of `holder`: a one-shot run (`report` null) builds the project as it is on disk and writes
     * its types; a watch compilation applies its report and renders the types behind it.
     */
    async begin(holder: object, report: WatchReport | null): Promise<void> {
        this.#holders.add(holder)
        this.#unregister ??= registerBridge(this.id, this)
        await this.#sync(report)
    }

    /** `holder` is done (a one-shot run finished, or its watch closed); the last one disposes the session. */
    async release(holder: object): Promise<void> {
        if (!this.#holders.delete(holder) || this.#holders.size > 0) return
        this.#unregister?.()
        this.#unregister = null
        await this.#dispose()
    }

    async source(file: string, code: string): Promise<LoadedSource | null> {
        // With no committed revision the compilation already carries the failure; the bytes pass through.
        const session = this.#started
        if (session === null || ownerOf(session.current, file) === null)
            return null
        if (ownerOf(session.current, file)!.texts.get(file) !== code) {
            const name = path.relative(this.root, file)
            if (this.#failure !== null)
                throw new Error(
                    `tailwind-x: ${name} is not compiled: its revision failed (see the tailwind-x error)`
                )
            await this.#sync({ modified: [file], removed: [] })
            if (ownerOf(session.current, file)?.texts.get(file) !== code)
                throw new Error(
                    `tailwind-x: ${name} changed while it was compiled`
                )
        }
        const residual = session.transform(file, code)
        if (residual === null) return null
        return { code: residual.code, map: residual.map }
    }

    async stylesheet(file: string): Promise<LoadedStylesheet | null> {
        const session = this.#started
        for (const entry of session?.current?.entries.values() ?? [])
            if (entry.spec.css === file) {
                this.#libraryValues.delete(file)
                return { css: entry.css }
            }
        return null
    }

    async library(
        file: string,
        code: string
    ): Promise<LoadedLibraryCss | null> {
        this.#libraryValues.delete(file)
        const session = this.#started
        if (session === null) return null
        const revision = session.current
        const decision = new LibraryCss({
            linkedPackages: () =>
                revision === null
                    ? new Map()
                    : this.#libraryIndexOf(revision).linked,
        }).decide(file, code, (packageName) =>
            this.#libraryValues.set(file, {
                packageName,
                value: this.libraryVersion(revision, packageName),
            })
        )
        return decision.kind === 'keep'
            ? null
            : {
                  css: decision.css,
                  dependencies:
                      decision.companion === null ? [] : [decision.companion],
              }
    }

    /** Consumes the scalar observed by the loader decision for `file`. */
    libraryDecision(file: string): LibraryCssValue | null {
        const decision = this.#libraryValues.get(file)
        if (decision === undefined) return null
        this.#libraryValues.delete(file)
        return decision
    }

    /** A package's complete per-entry link state, memoized once per revision and package name. */
    libraryVersion(
        revision: HostSessionRevision | null,
        packageName: string
    ): string {
        if (revision === null) return 'none'
        const index = this.#libraryIndexOf(revision)
        const known = index.values.get(packageName)
        if (known !== undefined) return known
        const pairs = index.packages.get(packageName)
        const version =
            pairs === undefined
                ? 'none'
                : sha256(JSON.stringify([index.entryIds, pairs]))
        index.values.set(packageName, version)
        return version
    }

    /** Applies a compilation's report (a fresh session builds from disk); a failure is kept, the commit stays. */
    async #sync(report: WatchReport | null): Promise<void> {
        const fresh = this.#session === null
        try {
            const session = await this.#ensure(report)
            await session.apply(
                fresh || report === null ? [] : this.#eventsOf(session, report)
            )
            this.#failure = null
            if (report === null) await session.renderTypes()
            else
                session
                    .afterCommit({ warm: false })
                    .catch((error: unknown) => this.#report(error))
        } catch (error) {
            this.#failure = error
        }
    }

    /** The started session; an edit of the config file restarts it, since a session reads its config once. */
    async #ensure(report: WatchReport | null): Promise<HostSession> {
        const configFile = this.#started?.config.file
        if (
            report !== null &&
            typeof this.#options.config === 'string' &&
            configFile !== undefined &&
            [...(report.modified ?? []), ...(report.removed ?? [])].includes(
                configFile
            )
        )
            await this.#dispose()
        this.#session ??= this.#open()
        try {
            return await this.#session
        } catch (error) {
            this.#session = null
            throw error
        }
    }

    async #open(): Promise<HostSession> {
        const { config, sourceFiles } = this.#options
        const root = this.root
        this.#started = await this.#start({
            root,
            ...(typeof config === 'string'
                ? { configFile: path.resolve(root, config) }
                : { config }),
            ...(sourceFiles === undefined ? {} : { sourceFiles }),
        })
        this.#cssEntries = new Set(
            this.#started.configuredEntries().map(({ css }) => css)
        )
        return this.#started
    }

    #eventsOf(session: HostSession, report: WatchReport): FileChange[] {
        const entries = [...(session.current?.entries.values() ?? [])]
        const stamps = new Map<string, string>()
        const stampOf = (file: string): string => {
            if (!stamps.has(file)) {
                const stat = fs.statSync(file, { throwIfNoEntry: false })
                stamps.set(
                    file,
                    stat === undefined
                        ? 'gone'
                        : `${stat.isFile() ? 'file' : 'other'}:${stat.mtimeMs}:${stat.size}`
                )
            }
            return stamps.get(file)!
        }
        const events = fileEventsOf(report.modified, report.removed, {
            isFile: (file) => stampOf(file).startsWith('file:'),
            known: (file) =>
                entries.some(
                    (entry) => entry.inputs.has(file) || entry.texts.has(file)
                ),
        }).filter(
            (event) => this.#applied.get(event.file) !== stampOf(event.file)
        )
        for (const event of events)
            this.#applied.set(event.file, stampOf(event.file))
        return events
    }

    async #dispose(): Promise<void> {
        const session = this.#session
        this.#session = null
        this.#started = null
        this.#cssEntries.clear()
        this.#applied.clear()
        this.#libraryValues.clear()
        if (session)
            await session.then(
                (started) => started.dispose(),
                () => {}
            )
    }

    #libraryIndexOf(revision: HostSessionRevision): LibraryIndex {
        const known = this.#libraryIndexes.get(revision)
        if (known !== undefined) return known
        const linked = new Map(
            [...revision.entries].map(([id, entry]) => [
                id,
                entry.linked.packages,
            ])
        )
        const entries = [...linked].sort(([left], [right]) =>
            compareUtf8(left, right)
        )
        const packages = new Map<string, [string, string[]][]>()
        for (const [id, records] of entries) {
            const versions = new Map<string, Set<string>>()
            for (const { name, version } of records) {
                let distinct = versions.get(name)
                if (distinct === undefined) {
                    distinct = new Set()
                    versions.set(name, distinct)
                }
                distinct.add(version)
            }
            for (const [name, distinct] of versions) {
                let pairs = packages.get(name)
                if (pairs === undefined) {
                    pairs = []
                    packages.set(name, pairs)
                }
                pairs.push([id, [...distinct].sort(compareUtf8)])
            }
        }
        // Entry membership also affects partial-link refusal, even when the linked rows are unchanged.
        const entryIds = sha256(JSON.stringify(entries.map(([id]) => id)))
        const index = {
            linked,
            entryIds,
            packages,
            values: new Map<string, string>(),
        }
        this.#libraryIndexes.set(revision, index)
        return index
    }
}

/** The entry that compiles `file` in a revision, or `null`. */
function ownerOf(
    revision: HostSessionRevision | null,
    file: string
): HostEntryRevision | null {
    for (const entry of revision?.entries.values() ?? [])
        if (entry.texts.has(file) && entry.program.files.has(file)) return entry
    return null
}
