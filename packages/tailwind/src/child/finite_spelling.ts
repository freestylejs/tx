/** Which of Tailwind's parses are finite spellings: the names a catalogue can list one by one. */
import type { TwCandidate } from './design_system.ts'

/** A bare number or percentage (`17`, `2.5`, `7%`): the values of an open form, which no catalogue lists. */
const OPEN_VALUE = /^(?:\d+(?:\.\d+)?|\.\d+)%?$/u

function isFinite(candidate: TwCandidate): boolean {
    // Tailwind reads a fraction (`w-3/7`) as a value and a modifier.
    if ((candidate.modifier ?? null) !== null) return false
    if (candidate.kind === 'static') return true
    if (candidate.kind === 'arbitrary') return false
    const value = candidate.value ?? null
    if (value === null) return true
    return (
        typeof value !== 'string' &&
        value.kind === 'named' &&
        (value.fraction ?? null) === null &&
        !OPEN_VALUE.test(value.value)
    )
}

/**
 * Whether a class is a finite spelling under every parse Tailwind gives it: a static utility, or a root with no value or
 * a named one, without a modifier. A class some parse reads as an open form (`border-x-17` is also `border` with the
 * value `x-17`) is not.
 */
export const isFiniteSpelling = (parses: readonly TwCandidate[]): boolean =>
    parses.length > 0 && parses.every(isFinite)
