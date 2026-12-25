import type { VariantRecord } from '../knowledge/evidence.ts'
import { compareUtf8 } from '../text/utf8.ts'

/**
 * The `$name` key a variant is written under in a style object (docs/guides/styling.md, Variants): the variant's
 * Tailwind segment in camelCase, `@` spelled `at-` (`focus-visible` → `$focusVisible`, `@md` → `$atMd`). A segment that
 * holds a bracket, parenthesis, colon, slash, backslash, star, percent sign or space has no alias.
 */
export function variantAlias(segment: string): string | null {
    if (segment.length === 0 || /[[\]():/\\*%\s]/u.test(segment)) return null
    const source = segment.startsWith('@') ? `at-${segment.slice(1)}` : segment
    return `$${source.replace(/-([a-zA-Z0-9])/gu, (_match, character: string) => character.toUpperCase())}`
}

/** One known variant: the key it is written under and the Tailwind segment it stands for. */
export interface KnownVariant {
    readonly alias: string
    readonly segment: string
}

/**
 * The `$name` keys of a style object, the one set the compiler accepts and the types offer (I8): every segment the
 * state's variants can be written as (`VariantRecord.segments`), under its alias. A functional variant's bare name is
 * none: it takes no style without a value. A segment an alias cannot hold (a bracket), and a compound of a compound
 * Tailwind does not suggest, is left to `tx.condition`. When two segments share an alias, the first in UTF-8 order
 * keeps it.
 */
export function knownVariants(
    variants: readonly VariantRecord[]
): readonly KnownVariant[] {
    const segments = new Set(variants.flatMap((variant) => variant.segments))
    const byAlias = new Map<string, string>()
    for (const segment of [...segments].sort(compareUtf8)) {
        const alias = variantAlias(segment)
        if (alias !== null && !byAlias.has(alias)) byAlias.set(alias, segment)
    }
    return [...byAlias]
        .map(([alias, segment]) => ({ alias, segment }))
        .sort((left, right) => compareUtf8(left.alias, right.alias))
}
