import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
    AutoSource,
    EntrySource,
    HostFailureReason,
    ReadEntry,
    SourceEntry,
    ThemeCss,
} from '@tailwind-x/model'
import {
    sliceIsolatedPrintedRules,
    slicePrintedRules,
} from '../evidence/css_slice.ts'
import {
    missingDesignSystemApis,
    missingLibraryApis,
    type TwCompiler,
    type TwDesignSystem,
    type TwLibrary,
    type TwLoadHooks,
} from './design_system.ts'
import { LoadedSheets, type StylesheetPlace } from './load_errors.ts'
import { type ReadRecorder, resolveFrom } from './recorder.ts'
import { NotLoadedError, StylesheetResolver } from './stylesheets.ts'

/** A request failure with its reason; the host answers it as a `HostFailure`. */
export class HostFailureError extends Error {
    readonly reason: HostFailureReason
    /** The stylesheet the failure is about, when it is about one. */
    readonly place: StylesheetPlace | null
    readonly recoveryFiles: readonly string[]

    constructor(
        reason: HostFailureReason,
        message: string,
        place: StylesheetPlace | null = null,
        recoveryFiles: readonly string[] = []
    ) {
        super(message)
        this.name = 'HostFailureError'
        this.reason = reason
        this.place = place
        this.recoveryFiles = recoveryFiles
    }
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** A failed load has no state to return, but its observed reads are still repair inputs. */
export function loadFailureWithReads(
    root: string,
    error: unknown,
    reads: readonly ReadEntry[]
): HostFailureError {
    const observed = reads
        .filter((read) => read.kind !== 'env' && read.kind !== 'directory')
        .map((read) => path.resolve(root, read.path))
    return error instanceof HostFailureError
        ? new HostFailureError(error.reason, error.message, error.place, [
              ...new Set([...error.recoveryFiles, ...observed]),
          ])
        : new HostFailureError('internal', messageOf(error), null, observed)
}

/** A stylesheet as the load hooks return it. */
type LoadedStylesheet = Awaited<ReturnType<TwLoadHooks['loadStylesheet']>>

export class TailwindState {
    readonly root: string
    readonly version: string
    /** The real path of the Tailwind package. */
    readonly packageDir: string
    readonly #designSystem: TwDesignSystem
    /** Whether nothing has been compiled in the state's own design system yet. */
    #pristine = true
    readonly #library: TwLibrary
    /** The entry's own CSS: the file's bytes, or the inline text. */
    readonly #base: string
    /** The entry's theme projection, appended after `#base`; `null` for a tokenless entry. */
    #theme: ThemeCss | null
    readonly #hooks: TwLoadHooks
    /** The stylesheets of a file entry's loads, to place a failure in. */
    readonly #sheets: LoadedSheets | null
    #compiler: Promise<TwCompiler> | null = null
    /** The stylesheets the state's loads read, by request: each compile reads the state's own text. */
    readonly #stylesheets: Map<string, Promise<LoadedStylesheet>>
    /** Stripped (`@source inline()` removed) stylesheets cached per request for `buildExact(..., false)`. */
    readonly #strippedStylesheets = new Map<string, Promise<LoadedStylesheet>>()
    #environment: Promise<TwDesignSystem> | null = null

    private constructor(input: {
        root: string
        version: string
        packageDir: string
        designSystem: TwDesignSystem
        library: TwLibrary
        base: string
        theme: ThemeCss | null
        hooks: TwLoadHooks
        sheets: LoadedSheets | null
        stylesheets: Map<string, Promise<LoadedStylesheet>>
    }) {
        this.root = input.root
        this.version = input.version
        this.packageDir = input.packageDir
        this.#designSystem = input.designSystem
        this.#library = input.library
        this.#base = input.base
        this.#theme = input.theme
        this.#hooks = input.hooks
        this.#sheets = input.sheets
        this.#stylesheets = input.stylesheets
    }

    static async load(
        root: string,
        entry: EntrySource,
        recorder: ReadRecorder
    ): Promise<TailwindState> {
        const { library, packageDir, version } = await importTailwind(
            root,
            recorder
        )
        const stylesheets = new StylesheetResolver(recorder)
        const base =
            entry.kind === 'file' ? path.dirname(entry.path) : entry.base
        let entryCss: string
        try {
            entryCss =
                entry.kind !== 'file'
                    ? entry.css
                    : entry.text === undefined
                      ? recorder.readRecorded('stylesheet', entry.path)
                      : recorder.recordText(
                            'stylesheet',
                            entry.path,
                            entry.text
                        )
        } catch (error) {
            throw new HostFailureError(
                'entry-failed',
                messageOf(error),
                null,
                entry.kind === 'file' ? [entry.path] : []
            )
        }
        const theme = entry.kind === 'file' ? (entry.theme ?? null) : null
        const sheets =
            entry.kind === 'file'
                ? new LoadedSheets(library, packageDir, entry.path, entryCss)
                : null
        const cachedSheets = new Map<string, Promise<LoadedStylesheet>>()
        const hooks: TwLoadHooks = {
            base,
            async loadStylesheet(id, from) {
                // Tailwind's own stylesheets resolve from its package, whoever imports them.
                const file =
                    id === 'tailwindcss' || id.startsWith('tailwindcss/')
                        ? stylesheets.resolve(
                              id.replace(/^tailwindcss/u, '.'),
                              packageDir
                          )
                        : stylesheets.resolve(id, from)
                const content = recorder.readRecorded('stylesheet', file)
                sheets?.read(file, content)
                const loaded = { path: file, base: path.dirname(file), content }
                cachedSheets.set(`${id}\0${from}`, Promise.resolve(loaded))
                return loaded
            },
            async loadModule(id, from) {
                let url: string
                try {
                    url = resolveFrom(id, from)
                } catch (error) {
                    throw new NotLoadedError(
                        'module',
                        id,
                        from,
                        `cannot resolve "${id}" from ${from}: ${messageOf(error)}`
                    )
                }
                let loaded: { default?: unknown }
                try {
                    loaded = (await recorder.importing(
                        url.startsWith('file:') ? fileURLToPath(url) : url,
                        () => import(url)
                    )) as { default?: unknown }
                } catch (error) {
                    throw new NotLoadedError(
                        'module',
                        id,
                        from,
                        `"${id}" failed to load: ${messageOf(error)}`
                    )
                }
                const file = fileURLToPath(url)
                return {
                    path: file,
                    base: path.dirname(file),
                    module: loaded.default ?? loaded,
                }
            },
        }
        let designSystem: TwDesignSystem
        try {
            // oxlint-disable-next-line no-underscore-dangle -- Tailwind's own API name
            designSystem = await library.__unstable__loadDesignSystem(
                composedCss(entryCss, theme),
                hooks
            )
        } catch (error) {
            throw await entryFailure(error, sheets, hooks)
        }
        const missing = missingDesignSystemApis(designSystem)
        if (missing.length > 0)
            throw new HostFailureError(
                'tailwind-unsupported',
                `tailwindcss ${version} lacks ${missing.join(', ')}`
            )
        return new TailwindState({
            root,
            version,
            packageDir,
            designSystem,
            library,
            base: entryCss,
            theme,
            hooks,
            sheets,
            stylesheets: cachedSheets,
        })
    }

    /** What Tailwind compiles: the entry's CSS, then the theme projection's two halves. */
    get #css(): string {
        return composedCss(this.#base, this.#theme)
    }

    /**
     * New theme values: the `tailwind` half stays, so the design system and its knowledge stay; the retained
     * compiler is dropped, and the next build compiles the new composed CSS.
     */
    replaceThemeValues(values: string): void {
        if (this.#theme === null)
            throw new HostFailureError(
                'invalid-request',
                'the loaded state has no theme projection: load it with one'
            )
        this.#theme = { tailwind: this.#theme.tailwind, values }
        this.#compiler = null
    }

    /** The theme prefix (`prefix(tw)`), `null` without one: every candidate of the state starts with it. */
    get prefix(): string | null {
        return this.#designSystem.theme.prefix ?? null
    }

    /** The state's own design system, for work that compiles (facts, variant targets, order). */
    get designSystem(): TwDesignSystem {
        this.#pristine = false
        return this.#designSystem
    }

    /**
     * A design system nothing has compiled in, for evidence: theme reads show only on a class's first compile in a
     * design system (`theme_reads.ts`). The state's own the first time, then a new load of the same CSS (plugin
     * modules are cached, so it costs one Tailwind load).
     */
    async pristineDesignSystem(): Promise<TwDesignSystem> {
        if (this.#pristine) {
            this.#pristine = false
            return this.#designSystem
        }
        return this.#designSystemOf(this.#css)
    }

    /** Whether the state was loaded with a theme projection. */
    get hasTheme(): boolean {
        return this.#theme !== null
    }

    /**
     * A design system of the entry's own CSS without the projection (TX1407's environment), loaded once: plugin
     * modules are cached, so it costs one Tailwind load.
     */
    environmentDesignSystem(): Promise<TwDesignSystem> {
        this.#environment ??= this.#designSystemOf(this.#base)
        return this.#environment
    }

    async #designSystemOf(css: string): Promise<TwDesignSystem> {
        try {
            // oxlint-disable-next-line no-underscore-dangle -- Tailwind's own API name
            return await this.#library.__unstable__loadDesignSystem(
                css,
                this.#queryHooks()
            )
        } catch (error) {
            throw await entryFailure(error, this.#sheets, this.#hooks)
        }
    }

    /** Drops the retained compiler (a failed proposal): the next build starts from the state's CSS alone. */
    resetCompiler(): void {
        this.#compiler = null
    }

    /** CSS for `candidates` from the retained compiler, which keeps every candidate it has seen. */
    async build(candidates: readonly string[]): Promise<string> {
        return (await this.#retained()).build([...candidates])
    }

    /**
     * Rules for candidates the committed build was not given, from a query compiler of this call alone: the state's
     * stylesheet and hooks, built with the current revision's committed input (`committed`) and the asked candidates,
     * then printed, read, sliced and released. Nothing is kept between calls, so an answer never depends on earlier
     * queries; a node shared between candidates holds the declarations of the committed and asked candidates only.
     */
    async queryRules(
        candidates: readonly string[],
        committed: readonly string[],
        committedCss?: string,
        committedClasses?: ReadonlySet<string> | null
    ): Promise<Readonly<Record<string, string | null>>> {
        if (candidates.length === 0) return Object.freeze({})
        const queryCompiler = () =>
            this.#library
                .compile(this.#css, this.#queryHooks())
                .catch(async (error: unknown) => {
                    throw await entryFailure(error, this.#sheets, this.#hooks)
                })
        if (
            committedCss !== undefined &&
            committed.length > 0 &&
            candidates.length < committed.length
        ) {
            const isolated = sliceIsolatedPrintedRules(
                (await queryCompiler()).build([...candidates]),
                candidates,
                committedCss,
                committedClasses
            )
            if (isolated !== null) return isolated
        }
        return slicePrintedRules(
            (await queryCompiler()).build([
                ...new Set([...committed, ...candidates]),
            ]),
            candidates
        )
    }

    /** The state's hooks, each stylesheet read once for the life of the state: a failed read is not kept. */
    #queryHooks(): TwLoadHooks {
        return {
            ...this.#hooks,
            loadStylesheet: (id, from) => {
                const key = `${id}\0${from}`
                const known = this.#stylesheets.get(key)
                if (known !== undefined) return known
                const loading = this.#hooks.loadStylesheet(id, from)
                this.#stylesheets.set(key, loading)
                loading.catch(() => this.#stylesheets.delete(key))
                return loading
            },
        }
    }

    /**
     * CSS for exactly `candidates` from a fresh compile of the state's CSS (a package's foundation and module
     * CSS); the retained compiler is untouched. Without `inline`, every `@source inline(…)` rule is left out of
     * the entry and of each stylesheet it imports (`@source not inline(…)` stays), so only `candidates` are built.
     */
    async buildExact(
        candidates: readonly string[],
        inline: boolean
    ): Promise<string> {
        const queryHooks = this.#queryHooks()
        const hooks: TwLoadHooks = inline
            ? queryHooks
            : {
                  ...queryHooks,
                  loadStylesheet: (id, from) => {
                      const key = `${id}\0${from}`
                      const known = this.#strippedStylesheets.get(key)
                      if (known !== undefined) return known
                      const loading = queryHooks
                          .loadStylesheet(id, from)
                          .then((sheet) => ({
                              ...sheet,
                              content: withoutInlineSources(sheet.content),
                          }))
                      this.#strippedStylesheets.set(key, loading)
                      loading.catch(() => this.#strippedStylesheets.delete(key))
                      return loading
                  },
              }
        try {
            const compiler = await this.#library.compile(
                inline ? this.#css : withoutInlineSources(this.#css),
                hooks
            )
            return compiler.build([...candidates])
        } catch (error) {
            throw await entryFailure(error, null, this.#hooks)
        }
    }

    /** A fresh definitions-only compile; it does not replace the retained compiler or design system. */
    async authoredCss(foundation: string) {
        const { AuthoredCss } = await import('./authored_css.ts')
        try {
            return await new AuthoredCss(
                this.#library,
                this.#hooks,
                this.packageDir
            ).build(this.#base, this.#theme, foundation)
        } catch (error) {
            throw await entryFailure(error, null, this.#hooks)
        }
    }

    /** The entry's `@source` globs and automatic-detection root, as Tailwind's `compile()` gives them. */
    async sources(): Promise<{
        sources: SourceEntry[]
        autoSource: AutoSource
    }> {
        const { root, sources, globs } = await this.#retained()
        return {
            sources:
                sources?.map(({ base, pattern, negated }) => ({
                    base,
                    pattern,
                    negated,
                })) ??
                (globs ?? []).map(({ base, pattern }) => ({
                    base,
                    pattern,
                    negated: false,
                })),
            autoSource:
                root === undefined || root === null || root === 'none'
                    ? (root ?? null)
                    : { base: root.base, pattern: root.pattern },
        }
    }

    #retained(): Promise<TwCompiler> {
        this.#compiler ??= this.#compile().catch((error: unknown) => {
            this.#compiler = null
            throw error
        })
        return this.#compiler
    }

    #compile(): Promise<TwCompiler> {
        return this.#library
            .compile(this.#css, this.#queryHooks())
            .catch(async (error: unknown) => {
                throw await entryFailure(error, this.#sheets, this.#hooks)
            })
    }
}

/** A failed load or compile of the entry's CSS, placed in the stylesheet it is about (`sheets`). */
async function entryFailure(
    error: unknown,
    sheets: LoadedSheets | null,
    hooks: TwLoadHooks
): Promise<HostFailureError> {
    return error instanceof HostFailureError
        ? error
        : new HostFailureError(
              error instanceof NotLoadedError && error.kind === 'module'
                  ? 'module-failed'
                  : 'entry-failed',
              messageOf(error),
              (await sheets?.placeOf(error, hooks)) ?? null,
              [
                  ...new Set([
                      ...(sheets?.files() ?? []),
                      ...(error instanceof NotLoadedError
                          ? error.missingPaths
                          : []),
                  ]),
              ]
          )
}

// `@source inline("…")` with its quoted argument (not `@source not inline(…)`), and its semicolon.
const INLINE_SOURCE =
    /@source\s+inline\((?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^)"'])*\)\s*;?/gu

/** A stylesheet without its `@source inline()` rules. */
export function withoutInlineSources(css: string): string {
    return css.replace(INLINE_SOURCE, '')
}

/** `<entry>\n<tailwind>\n<values>`, or the entry alone without a projection. */
function composedCss(base: string, theme: ThemeCss | null): string {
    return theme === null ? base : `${base}\n${theme.tailwind}\n${theme.values}`
}

/** The Tailwind package `root` resolves to, without importing it: its module URL, real directory and version. */
export function locateTailwind(
    root: string,
    recorder: ReadRecorder
): { url: string; packageDir: string; version: string } {
    let url: string
    try {
        url = resolveFrom('tailwindcss', root)
    } catch (error) {
        throw new HostFailureError(
            'tailwind-missing',
            `tailwindcss cannot be resolved from ${root}: ${messageOf(error)}`
        )
    }
    const packageDir = findPackageDir(
        fileURLToPath(url),
        'tailwindcss',
        recorder,
        'tailwind-unsupported'
    )
    const manifestPath = path.join(packageDir, 'package.json')
    const manifest = JSON.parse(
        recorder.readRecorded('manifest', manifestPath)
    ) as { name?: unknown; version?: unknown }
    if (manifest.name !== 'tailwindcss' || typeof manifest.version !== 'string')
        throw new HostFailureError(
            'tailwind-unsupported',
            `${manifestPath} is not a tailwindcss package`
        )
    if (!manifest.version.startsWith('4.'))
        throw new HostFailureError(
            'tailwind-unsupported',
            `tailwindcss ${manifest.version} is not a 4.x release`
        )
    return { url, packageDir, version: manifest.version }
}

export async function importTailwind(
    root: string,
    recorder: ReadRecorder
): Promise<{ library: TwLibrary; packageDir: string; version: string }> {
    const { url, packageDir, version } = locateTailwind(root, recorder)
    recorder.library(packageDir)
    const library = (await recorder.importing(
        fileURLToPath(url),
        () => import(url)
    )) as TwLibrary | { default: TwLibrary }
    const resolved =
        missingLibraryApis(library).length === 0
            ? (library as TwLibrary)
            : ((library as { default?: TwLibrary }).default ?? library)
    const missing = missingLibraryApis(resolved)
    if (missing.length > 0)
        throw new HostFailureError(
            'tailwind-unsupported',
            `tailwindcss ${version} lacks ${missing.join(', ')}`
        )
    return { library: resolved as TwLibrary, packageDir, version }
}

/**
 * The real directory of the package named `name` that holds `file`: the nearest directory above it whose
 * `package.json` has that name (`reason` when there is none).
 */
export function findPackageDir(
    file: string,
    name: string,
    recorder: ReadRecorder,
    reason: HostFailureReason
): string {
    for (
        let dir = path.dirname(fs.realpathSync(file));
        ;
        dir = path.dirname(dir)
    ) {
        const manifest = path.join(dir, 'package.json')
        if (fs.existsSync(manifest)) {
            try {
                const parsed = JSON.parse(
                    recorder.readRecorded('manifest', manifest)
                ) as { name?: unknown }
                if (parsed.name === name) return dir
            } catch {
                // keep looking upwards
            }
        }
        if (path.dirname(dir) === dir)
            throw new HostFailureError(
                reason,
                `no ${name} package.json above ${file}`
            )
    }
}
