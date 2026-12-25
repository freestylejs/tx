/**
 * The parts of Tailwind's design-system API the host reads, typed structurally. They are internal Tailwind APIs that
 * exist on every 4.x release (architecture §4.1); `assertDesignSystem` checks them when a state loads, so a release that
 * drops one fails as TX1404 before any evidence is taken.
 */

export interface TwAstNode {
    readonly kind: string
    readonly selector?: string
    readonly name?: string
    readonly params?: string
    readonly property?: string
    readonly value?: string | null
    readonly important?: boolean
    readonly nodes?: readonly TwAstNode[]
}

export interface TwNamedOrArbitrary {
    readonly kind: 'named' | 'arbitrary'
    readonly value: string
    readonly fraction?: string | null
    readonly dataType?: string | null
}

export interface TwCandidate {
    readonly kind: 'static' | 'functional' | 'arbitrary'
    readonly root?: string
    readonly property?: string
    readonly value?: TwNamedOrArbitrary | string | null
    readonly modifier?: TwNamedOrArbitrary | null
    /** Innermost first: `md:hover:p-4` parses to `[hover, md]`. */
    readonly variants: readonly unknown[]
    readonly important: boolean
}

export interface TwThemeEntry {
    readonly value: string
    readonly options: number
}

export interface TwTheme {
    readonly prefix: string | null
    /** The theme's own store; a compile's lookups go through its `has` and `get` (every 4.x release so far). */
    readonly values?: unknown
    entries(): Iterable<readonly [string, TwThemeEntry]>
    keysInNamespaces(namespaces: Iterable<string>): string[]
    /** Enumerates one namespace (`container` reads `--breakpoint`). */
    namespace?(namespace: string): unknown
}

export interface TwSuggestionGroup {
    readonly values: readonly (string | null)[]
    readonly modifiers: readonly string[]
}

export interface TwVariantEntry {
    readonly kind: string
    readonly order: number
}

export interface TwDesignSystem {
    readonly theme: TwTheme
    readonly utilities: {
        keys(kind: 'functional' | 'static'): Iterable<string>
        getCompletions(root: string): readonly TwSuggestionGroup[]
        /** The registrations of one utility name: the core, `@utility`, plugins and configs each add one. */
        get?(name: string): readonly unknown[] | undefined
    }
    /** `@import "tailwindcss" important`: every utility is `!important`. */
    readonly important?: boolean
    readonly variants: {
        readonly variants: ReadonlyMap<string, TwVariantEntry>
    }
    getClassList(): readonly (readonly [
        string,
        { readonly modifiers: readonly string[] },
    ])[]
    getClassOrder(
        classes: readonly string[]
    ): readonly (readonly [string, bigint | null])[]
    getVariants(): readonly {
        readonly name: string
        readonly values: readonly string[]
        readonly isArbitrary: boolean
        readonly hasDash: boolean
    }[]
    parseCandidate(raw: string): Iterable<TwCandidate>
    /** Tailwind's printed form of a parsed candidate; absent on some 4.x releases (the spelling as written is used). */
    printCandidate?(candidate: TwCandidate): string
    /** A variant as written (`md`, `group-hover`, `[&>*]`); `null` when Tailwind has no such variant. */
    parseVariant(raw: string): unknown
    compileAstNodes(
        candidate: TwCandidate
    ): readonly { readonly node: TwAstNode }[]
    candidatesToCss(classes: readonly string[]): readonly (string | null)[]
}

export interface TwCompiler {
    build(candidates: string[]): string
    /** Where automatic source detection starts: `null` auto, `'none'`, or `source("…")`'s glob. */
    readonly root?:
        | null
        | 'none'
        | { readonly base: string; readonly pattern: string }
    /** `@source` globs, Tailwind 4.1+. */
    readonly sources?: readonly {
        readonly base: string
        readonly pattern: string
        readonly negated: boolean
    }[]
    /** `@source` globs, Tailwind 4.0. */
    readonly globs?: readonly {
        readonly base: string
        readonly pattern: string
    }[]
}

export interface TwLoadHooks {
    readonly base: string
    /** The stylesheet's file, named in a syntax error's place (Tailwind 4.2+; earlier releases ignore it). */
    readonly from?: string
    loadStylesheet(
        id: string,
        base: string
    ): Promise<{ path: string; base: string; content: string }>
    loadModule(
        id: string,
        base: string,
        resourceHint: string
    ): Promise<{ path: string; base: string; module: unknown }>
}

/** The Tailwind package's entry module, as the host imports it. */
export interface TwLibrary {
    __unstable__loadDesignSystem(
        css: string,
        hooks: TwLoadHooks
    ): Promise<TwDesignSystem>
    compile(css: string, hooks: TwLoadHooks): Promise<TwCompiler>
}

const LIBRARY_FUNCTIONS = ['__unstable__loadDesignSystem', 'compile'] as const
const DESIGN_SYSTEM_FUNCTIONS = [
    'getClassList',
    'getClassOrder',
    'getVariants',
    'parseCandidate',
    'parseVariant',
    'compileAstNodes',
    'candidatesToCss',
] as const

/** The names of the APIs a Tailwind library lacks; empty when it has every one. */
export function missingLibraryApis(library: unknown): string[] {
    const record = (library ?? {}) as Record<string, unknown>
    return LIBRARY_FUNCTIONS.filter(
        (name) => typeof record[name] !== 'function'
    )
}

export function missingDesignSystemApis(ds: unknown): string[] {
    const record = (ds ?? {}) as Record<string, unknown>
    const missing: string[] = DESIGN_SYSTEM_FUNCTIONS.filter(
        (name) => typeof record[name] !== 'function'
    )
    const theme = record.theme as Record<string, unknown> | undefined
    if (typeof theme?.entries !== 'function') missing.push('theme.entries')
    if (typeof theme?.keysInNamespaces !== 'function')
        missing.push('theme.keysInNamespaces')
    const utilities = record.utilities as Record<string, unknown> | undefined
    if (typeof utilities?.keys !== 'function') missing.push('utilities.keys')
    if (typeof utilities?.getCompletions !== 'function')
        missing.push('utilities.getCompletions')
    const variants = record.variants as Record<string, unknown> | undefined
    if (!(variants?.variants instanceof Map)) missing.push('variants.variants')
    return missing
}
