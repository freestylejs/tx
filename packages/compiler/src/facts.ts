import type { ArbitraryKind, FactAnswer, ThemeSurface } from '@tailwind-x/model'

/**
 * The compiler's view of Tailwind knowledge (architecture §4.2, §10.2): the facts of
 * the classes a program uses, as the user-code host derived them from the
 * user's own Tailwind. The compiler never decides a key, a cell or a flag; it
 * reads them here. `UsedClass` and `FactAnswer` are the host's `facts` records.
 */
export type { FactAnswer, UsedClass } from '@tailwind-x/model'

export interface FactSource {
    /** The answer for a candidate the session asked about; `undefined` when it never asked. */
    fact(candidate: string): FactAnswer | undefined
    /**
     * A bundle's classes (the candidates of one array value, `bundleOf`) in the installed Tailwind's stylesheet order:
     * each class's position in one `getClassOrder` over the bundle, `null` when Tailwind gives none; `undefined` when
     * the session never asked (keys-and-merging §4.7, TX1211).
     */
    order(
        bundle: readonly string[]
    ): ReadonlyMap<string, bigint | null> | undefined
}

/** The identity of a bundle as the session asks the host about it. */
export const bundleId = (bundle: readonly string[]): string =>
    bundle.join('\u0000')

/** What the compiler knows about the state besides class facts. */
export interface StateFacts {
    /**
     * The Tailwind variant segment a `$name` key stands for (`focusVisible` →
     * `focus-visible`, model `knownVariants`), or `null` when the state has no
     * such variant (TX1101). The types offer exactly these keys (I8).
     */
    variantSegment(name: string): string | null
    /** Every name `variantSegment` knows (`focusVisible`), in the state's order. */
    readonly variantNames: readonly string[]
    /** Selector → the registered variant that names it (`&::placeholder` → `placeholder`). */
    readonly variantTargets: ReadonlyMap<string, string>
    /** The state's theme prefix (`@import "tailwindcss" prefix(tw)` → `tw`), or `null`. */
    readonly prefix: string | null
    /**
     * The functional utility roots of a key's catalogue classes, in UTF-8 order: every root that is a `-` prefix of a
     * class the key holds. Variables and tokens choose among them by probe (keys-and-merging §5).
     */
    rootsOf(key: string): readonly string[]
    /**
     * The composed state's theme surface (the entry CSS with its theme projection loaded): the namespaces its
     * roots request and its variants resolve in, and how each is projected. Post-load checks read it (TX1251, TX1265).
     */
    readonly theme: ThemeSurface
    /** The roots that request `namespace` among their value theme keys (model `tokenRoots`), in UTF-8 order. */
    tokenRoots(namespace: string): readonly string[]
}

/**
 * Which parts of each written class Tailwind's parses put in brackets (`strict.disableArbitraryLiteral`, TX1208): the
 * property (`[color:red]`), the value (`p-[1rem]`), the modifier (`bg-red-500/[0.3]`), over every parse the host's
 * `candidateForms` returns, whether or not they agree on one printed form; `[]` for a class Tailwind does not parse
 * (its facts report it), `undefined` for one never asked.
 */
export interface ArbitraryLiterals {
    kinds(candidate: string): readonly ArbitraryKind[] | undefined
}
