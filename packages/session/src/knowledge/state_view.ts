import type { StateFacts } from '@tailwind-x/compiler'
import {
    type CatalogueSummary,
    keyRoots,
    knownVariants,
    type ThemeSurface,
    tokenRoots,
} from '@tailwind-x/model'

/**
 * The compiler's view of a loaded state besides class facts (architecture §4.2),
 * read from the state's catalogue summary: the Tailwind segment each `$name`
 * key stands for (model `knownVariants`, the same set the types offer, I8),
 * which variant names a foreign target's selector, and the functional roots
 * of each key's classes (keys-and-merging §5); and the state's theme surface
 * with the roots a token namespace reaches.
 */
export class StateView implements StateFacts {
    readonly variantTargets: ReadonlyMap<string, string>
    readonly variantNames: readonly string[]
    readonly prefix: string | null
    readonly theme: ThemeSurface
    /** `focusVisible` → `focus-visible`: each key without its `$`. */
    readonly #segments: ReadonlyMap<string, string>
    readonly #summary: CatalogueSummary
    /** Key → its classes' functional roots, built on the first variable a program declares. */
    #roots: ReadonlyMap<string, readonly string[]> | null = null
    readonly #tokenRoots = new Map<string, readonly string[]>()

    constructor(summary: CatalogueSummary, theme: ThemeSurface) {
        this.#summary = summary
        this.theme = theme
        this.prefix = summary.prefix
        this.variantTargets = variantTargetsOf(summary)
        this.#segments = new Map(
            knownVariants(summary.variants).map(({ alias, segment }) => [
                alias.slice(1),
                segment,
            ])
        )
        this.variantNames = [...this.#segments.keys()]
    }

    variantSegment(name: string): string | null {
        return this.#segments.get(name) ?? null
    }

    rootsOf(key: string): readonly string[] {
        this.#roots ??= keyRoots(this.#summary)
        return this.#roots.get(key) ?? []
    }

    tokenRoots(namespace: string): readonly string[] {
        let roots = this.#tokenRoots.get(namespace)
        if (roots === undefined) {
            roots = tokenRoots(this.#summary.namespaces, namespace)
            this.#tokenRoots.set(namespace, roots)
        }
        return roots
    }
}

/** The state's registered selectors, shared by every residual encoder. */
export function variantTargetsOf(
    summary: CatalogueSummary
): ReadonlyMap<string, string> {
    return new Map(
        summary.variantTargets.map(({ selector, variant }) => [
            selector,
            variant,
        ])
    )
}
