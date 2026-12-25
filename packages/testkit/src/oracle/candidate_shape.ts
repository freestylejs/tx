/** The candidate a registration's compile function is called with, as the installed Tailwind parses one. */
import { isRecord } from './guards.ts'
import type { OracleDesignSystem } from './installed.ts'
import { UNDEFINED_WORD } from './variant_probe.ts'

/** A candidate of `root` with a named value: Tailwind's own reading of a value no class has, renamed. */
export function syntheticCandidatesOf(
    system: OracleDesignSystem,
    prefix: string,
    root: string
): (value: string) => Readonly<Record<string, unknown>> {
    const stem = `${prefix}${root}-`
    const parsed = [
        ...(typeof system.parseCandidate === 'function'
            ? system.parseCandidate(stem + UNDEFINED_WORD)
            : []),
    ].find(
        (candidate) =>
            isRecord(candidate) &&
            candidate['kind'] === 'functional' &&
            candidate['root'] === root
    )
    const shape = isRecord(parsed)
        ? parsed
        : {
              kind: 'functional',
              root,
              modifier: null,
              variants: [],
              important: false,
          }
    return (value) => ({
        ...shape,
        value: { kind: 'named', value, fraction: null },
        raw: stem + value,
    })
}

/** Each reading of a spelling, or the named shape when the parser gives none. */
export function candidatesOf(
    system: OracleDesignSystem,
    prefix: string,
    root: string
): (value: string) => readonly unknown[] {
    const stem = `${prefix}${root}-`
    const synthetic = syntheticCandidatesOf(system, prefix, root)
    return (value) => {
        const parsed =
            typeof system.parseCandidate === 'function'
                ? system.parseCandidate(stem + value)
                : []
        const candidates: readonly unknown[] = Array.isArray(parsed)
            ? parsed
            : [...parsed]
        return candidates.length === 0 ? [synthetic(value)] : candidates
    }
}
