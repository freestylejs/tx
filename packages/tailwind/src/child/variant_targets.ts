/**
 * The static variants whose CSS styles another element (keys-and-merging §4.2): `<variant>:block` compiled in a state
 * puts every declaration under foreign selectors, outside any at-rule (one for `placeholder`, several for `marker`). The selector is placed by model's own
 * `classDeclarations`, so it reads exactly as a class fact's `target` does (`&::placeholder`). Compiling in a design
 * system spoils later theme-read captures there (`theme_reads.ts`): run this after the state's evidence.
 */
import {
    classDeclarations,
    compareUtf8,
    type VariantRecord,
    type VariantTarget,
} from '@tailwind-x/model'
import { CatalogueCompiler } from '../evidence/catalogue.ts'
import type { TwDesignSystem } from './design_system.ts'

/** One `{ selector, variant }` per selector, the first static variant in UTF-8 order winning; sorted by selector. */
export function variantTargetsOf(
    ds: TwDesignSystem,
    variants: readonly VariantRecord[]
): VariantTarget[] {
    const names = variants
        .filter((variant) => variant.kind === 'static')
        .map((variant) => variant.name)
        .sort(compareUtf8)
    const compiler = new CatalogueCompiler(ds, {
        classList: [],
        captureThemeReads: false,
    })
    const prefix = ds.theme.prefix ? `${ds.theme.prefix}:` : ''
    const compiled = compiler.compile(
        names.map((name) => `${prefix}${name}:block`)
    )
    const bySelector = new Map<string, string>()
    names.forEach((name, index) => {
        const declarations = classDeclarations(compiled[index]!)
        if (
            declarations.length === 0 ||
            !declarations.every(
                (declaration) =>
                    declaration.foreign && !declaration.insideAtRule
            )
        )
            return
        // A variant of several rules (`marker`: `& *::marker` and `&::marker`) is named by its selectors in CSS order.
        const selector = [
            ...new Set(declarations.map((declaration) => declaration.target)),
        ].join(', ')
        if (!bySelector.has(selector)) bySelector.set(selector, name)
    })
    return [...bySelector]
        .sort(([left], [right]) => compareUtf8(left, right))
        .map(([selector, variant]) => ({ selector, variant }))
}
