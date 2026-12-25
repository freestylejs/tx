/**
 * The `$name` keys of a style object come from model's `knownVariants`: the compiler accepts exactly the keys the
 * types offer (I8).
 */
import {
    type CatalogueSummary,
    type KnownVariant,
    knownVariants as knownVariantsOf,
} from '@tailwind-x/model'

export type { KnownVariant }

export function knownVariants(
    summary: CatalogueSummary
): readonly KnownVariant[] {
    return knownVariantsOf(summary.variants)
}
