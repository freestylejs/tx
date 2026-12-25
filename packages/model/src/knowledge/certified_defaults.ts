import { canonicalProperty, propertyKeyName } from '../keys/properties.ts'
import {
    longhandFootprint,
    TX_KEY_WRITING_MODES,
} from '../keys/writing_modes.ts'
import { type Declaration, singleVariable } from './declarations.ts'
import type { VariableFacts } from './variable_graph.ts'

/**
 * Certified defaults (keys-and-merging §3.4): `P: var(--v[, fallback])` that
 * Tailwind pairs with the utilities writing `--v`. A certified default is no
 * write: it is left out of a class's key decision and cells.
 */

/** Whether `outer` covers every longhand of `inner` in every writing mode. */
function covers(outer: string, inner: string): boolean {
    return TX_KEY_WRITING_MODES.every((mode) => {
        const outerSet = new Set(longhandFootprint(outer, mode))
        return longhandFootprint(inner, mode).every((longhand) =>
            outerSet.has(longhand)
        )
    })
}

/**
 * Writer evidence for `P: var(--v, …)` at a target: some catalogue class
 * writes `--v` there, and every one that does declares `P` (or a shorthand
 * covering it) with the value it writes to `--v`, declares nothing of `P`'s
 * name, or resets `--v` to `initial`.
 */
function writersCertify(
    property: string,
    variable: string,
    target: string,
    facts: VariableFacts
): boolean {
    const writers = facts.writers(variable, target)
    if (writers.length === 0) return false
    const name = propertyKeyName(property)
    return writers.every((writer) => {
        if (writer.value === 'initial') return true
        let named = false
        for (const declaration of writer.declarations) {
            if (declaration.property.startsWith('--')) continue
            const declared = canonicalProperty(declaration.property)
            if (
                covers(declared, property) &&
                declaration.value === writer.value
            )
                return true
            if (propertyKeyName(declared) === name) named = true
        }
        return !named
    })
}

/**
 * The certified defaults among a class's declarations: outside any at-rule,
 * for a variable the class does not write and the writers certify, and only
 * beside a write of another key name at the same target (a default never
 * removes a class's only declaration there).
 */
export function certifiedDefaults(
    declarations: readonly Declaration[],
    facts: VariableFacts
): ReadonlySet<Declaration> {
    const written = new Set<string>()
    for (const declaration of declarations)
        if (declaration.property.startsWith('--'))
            written.add(declaration.property)
    const candidates = new Set<Declaration>()
    for (const declaration of declarations) {
        if (declaration.property.startsWith('--') || !declaration.unconditional)
            continue
        const variable = singleVariable(declaration.value)
        if (variable === null || written.has(variable)) continue
        if (
            writersCertify(
                canonicalProperty(declaration.property),
                variable,
                declaration.target,
                facts
            )
        )
            candidates.add(declaration)
    }
    const certified = new Set<Declaration>()
    for (const candidate of candidates) {
        const name = propertyKeyName(canonicalProperty(candidate.property))
        if (
            declarations.some(
                (declaration) =>
                    !declaration.property.startsWith('--') &&
                    !candidates.has(declaration) &&
                    declaration.target === candidate.target &&
                    propertyKeyName(canonicalProperty(declaration.property)) !==
                        name
            )
        )
            certified.add(candidate)
    }
    return certified
}
