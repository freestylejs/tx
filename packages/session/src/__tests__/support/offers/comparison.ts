/**
 * Offered = accepted, as plain data: what the types offer, what the compiler did with each spelling, and what the
 * independent oracle found. Every rule here is a function of its observation, so each can be shown to fail.
 */
import type { ValueRead } from '@tailwind-x/testkit'

/** One disagreement, as a report prints it. */
export interface Finding {
    readonly rule: Rule
    readonly spelling: string
    /** The key it concerns; `null` for a variant. */
    readonly key: string | null
    /** Where the fact comes from: the oracle's sources, a diagnostic, a probe. */
    readonly source: string
}

export type Rule =
    /** Tailwind takes a root's value apart, so it can have classes no word of it spells: their list is not known. */
    | 'unlisted-values'
    /** Tailwind has the class and the compiler keys it; the types do not list it under that key. */
    | 'omission'
    /** The types list a class under a key the compiler does not give it. */
    | 'key-drift'
    /** Tailwind has the class; the compiler refuses it under every key. */
    | 'refused-class'
    /** The types list it; the compiler rejects it. */
    | 'rejected-offer'
    /** The types list it; Tailwind prints nothing for it. */
    | 'ghost-offer'
    /** The types list it and the compiler takes it; its CSS is not in the stylesheet. */
    | 'lost-offer'
    /** A hand-written witness is missing or under another key. */
    | 'anchor'
    /** The types take a spelling that is wrong. */
    | 'loose-type'
    /** The compiler takes a spelling that is wrong. */
    | 'loose-compiler'
    /** The types reject a spelling that is right. */
    | 'tight-type'
    /** The types offer an alias the compiler rejects or that prints nothing. */
    | 'dead-alias'
    /** Tailwind has the segment; no alias offers it. */
    | 'missing-alias'

export interface OracleName {
    /** The class as an author writes it, prefix included. */
    readonly spelling: string
    readonly sources: readonly string[]
    readonly companion: boolean
}

export interface ClassObservation {
    readonly byKey: ReadonlyMap<string, ReadonlySet<string>>
    readonly oracle: readonly OracleName[]
    /** The key the compiler classifies a spelling under; absent when it refuses it. */
    readonly keys: ReadonlyMap<string, string>
    /** `pairId(key, spelling)` → the diagnostic that rejected it. */
    readonly rejected: ReadonlyMap<string, string>
    /** The spellings Tailwind prints CSS for, of those offered. */
    readonly printed: ReadonlySet<string>
    /** The classes the compiled entry's CSS holds rules for. */
    readonly emitted: ReadonlySet<string>
    /** The marker classes, which emit no CSS by definition. */
    readonly markers: ReadonlySet<string>
}

export const pairId = (key: string, spelling: string): string =>
    `${key}\u0000${spelling}`

/** The oracle's classes against the types: each under the compiler's key, and under no other. */
export function forwardFindings(seen: ClassObservation): Finding[] {
    const offeredUnder = new Map<string, string[]>()
    for (const [key, literals] of seen.byKey)
        for (const spelling of literals)
            offeredUnder.set(spelling, [
                ...(offeredUnder.get(spelling) ?? []),
                key,
            ])
    const findings: Finding[] = []
    for (const { spelling, sources, companion } of seen.oracle) {
        const source = sources.join('+')
        const key = seen.keys.get(spelling)
        if (key === undefined) {
            findings.push({
                rule: 'refused-class',
                spelling,
                key: null,
                source,
            })
            continue
        }
        const offered = offeredUnder.get(spelling) ?? []
        if (!offered.includes(key)) {
            if (!companion)
                findings.push({ rule: 'omission', spelling, key, source })
            const diagnostic = seen.rejected.get(pairId(key, spelling))
            if (diagnostic !== undefined)
                findings.push({
                    rule: 'refused-class',
                    spelling,
                    key,
                    source: diagnostic,
                })
        }
        for (const other of offered)
            if (other !== key)
                findings.push({
                    rule: 'key-drift',
                    spelling,
                    key: other,
                    source: `the compiler's key is ${key}`,
                })
    }
    return findings
}

/** Every offered pair: the compiler takes it, Tailwind prints it, and its CSS is in the entry's. */
export function reverseFindings(seen: ClassObservation): Finding[] {
    const findings: Finding[] = []
    for (const [key, literals] of seen.byKey)
        for (const spelling of literals) {
            const diagnostic = seen.rejected.get(pairId(key, spelling))
            if (diagnostic !== undefined)
                findings.push({
                    rule: 'rejected-offer',
                    spelling,
                    key,
                    source: diagnostic,
                })
            else if (seen.markers.has(spelling)) continue
            else if (!seen.printed.has(spelling))
                findings.push({
                    rule: 'ghost-offer',
                    spelling,
                    key,
                    source: 'Tailwind prints no rule',
                })
            else if (!seen.emitted.has(spelling))
                findings.push({
                    rule: 'lost-offer',
                    spelling,
                    key,
                    source: "no rule in the entry's CSS",
                })
        }
    return findings
}

export interface AnchorObservation {
    readonly anchors: Readonly<Record<string, string>>
    readonly byKey: ReadonlyMap<string, ReadonlySet<string>>
    readonly keys: ReadonlyMap<string, string>
    readonly oracle: ReadonlySet<string>
    accepts(key: string, spelling: string): boolean
}

/** The hand-written witnesses: a class of the oracle, at its key for the compiler, and assignable there alone. */
export function anchorFindings(seen: AnchorObservation): Finding[] {
    const findings: Finding[] = []
    for (const [spelling, key] of Object.entries(seen.anchors)) {
        const fail = (source: string) =>
            findings.push({ rule: 'anchor', spelling, key, source })
        if (!seen.oracle.has(spelling)) fail('the oracle does not find it')
        const compiled = seen.keys.get(spelling)
        if (compiled !== key)
            fail(`the compiler's key is ${compiled ?? 'none'}`)
        if (!seen.accepts(key, spelling)) fail('the types reject it here')
        const others = [...seen.byKey.keys()].filter(
            (other) => other !== key && seen.accepts(other, spelling)
        )
        if (others.length > 0)
            fail(
                `the types also take it under ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}`
            )
    }
    return findings
}

/** A spelling under a key, and whether it is right there. */
export interface Probe {
    readonly key: string
    readonly spelling: string
    readonly valid: boolean
}

export interface ProbeObservation {
    readonly probes: readonly Probe[]
    readonly rejected: ReadonlyMap<string, string>
    accepts(key: string, spelling: string): boolean
}

/** Open forms: a finite typo and a wrong key fail in the types and the compiler; a right form passes in both. */
export function probeFindings(seen: ProbeObservation): Finding[] {
    const findings: Finding[] = []
    for (const { key, spelling, valid } of seen.probes) {
        const typed = seen.accepts(key, spelling)
        const diagnostic = seen.rejected.get(pairId(key, spelling))
        const add = (rule: Rule, source: string) =>
            findings.push({ rule, spelling, key, source })
        if (valid && !typed) add('tight-type', 'an open form')
        if (valid && diagnostic !== undefined) add('rejected-offer', diagnostic)
        if (!valid && typed) add('loose-type', 'the types take it')
        if (!valid && diagnostic === undefined)
            add('loose-compiler', 'the compiler takes it')
    }
    return findings
}

/** The roots whose classes the oracle cannot list. */
export const readFindings = (reads: readonly ValueRead[]): Finding[] =>
    reads.map(({ root, read }) => ({
        rule: 'unlisted-values',
        spelling: root,
        key: null,
        source: read,
    }))

/** A variant segment Tailwind has, and the variant and value it spells. */
export interface SegmentFact {
    readonly segment: string
    readonly variant: string
    readonly live: boolean
    /** Static, or a functional value that comes from the theme: an obligation when it is live. */
    readonly obliged: boolean
}

export interface AliasObservation {
    readonly aliases: ReadonlySet<string>
    /** Each alias's segment in the entry's CSS; absent when it printed none. */
    readonly compiled: ReadonlyMap<string, string>
    /** Each alias's diagnostic. */
    readonly rejected: ReadonlyMap<string, string>
    readonly segments: readonly SegmentFact[]
    /** The alias the styling guide gives a segment; `null` when it has none. */
    aliasOf(segment: string): string | null
}

export function aliasFindings(seen: AliasObservation): Finding[] {
    const findings: Finding[] = []
    const offered = new Set<string>()
    for (const alias of seen.aliases) {
        const diagnostic = seen.rejected.get(alias)
        const segment = seen.compiled.get(alias)
        if (diagnostic !== undefined || segment === undefined)
            findings.push({
                rule: 'dead-alias',
                spelling: alias,
                key: null,
                source: diagnostic ?? "no rule in the entry's CSS",
            })
        else offered.add(segment)
    }
    // One value of a functional variant can be spelled two ways (`@sm`, `@-sm`): one alias offers it.
    const meanings = new Map<string, SegmentFact[]>()
    for (const fact of seen.segments) {
        if (!fact.live || !fact.obliged) continue
        const value = fact.segment.slice(fact.variant.length).replace(/^-/u, '')
        const id = `${fact.variant}\u0000${value}`
        meanings.set(id, [...(meanings.get(id) ?? []), fact])
    }
    for (const facts of meanings.values()) {
        const held = facts.some(({ segment }) => {
            const alias = seen.aliasOf(segment)
            return (
                alias === null ||
                offered.has(segment) ||
                seen.compiled.has(alias)
            )
        })
        const first = facts[0]
        if (!held && first !== undefined)
            findings.push({
                rule: 'missing-alias',
                spelling: first.segment,
                key: null,
                source: first.variant,
            })
    }
    return findings
}

/** A finding on one line: rule, spelling, key and source. */
export const findingLine = ({ rule, spelling, key, source }: Finding): string =>
    `${rule} ${spelling}${key === null ? '' : ` [${key}]`} (${source})`

export const findingLines = (findings: readonly Finding[]): string[] =>
    findings.map(findingLine).sort()

/** How many findings of one rule a failing test shows. */
const SHOWN = 120

/** The findings a failing test shows: every rule's, each up to a bound and then counted. */
export function shownFindings(findings: readonly Finding[]): string[] {
    const byRule = new Map<Rule, Finding[]>()
    for (const finding of findings) {
        const list = byRule.get(finding.rule) ?? []
        list.push(finding)
        byRule.set(finding.rule, list)
    }
    return [...byRule].flatMap(([rule, list]) => {
        const lines = findingLines(list)
        return lines.length > SHOWN
            ? [
                  ...lines.slice(0, SHOWN),
                  `${rule}: ${lines.length - SHOWN} more`,
              ]
            : lines
    })
}
