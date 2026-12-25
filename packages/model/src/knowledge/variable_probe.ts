import { authoringKeyName } from '../keys/key_rule.ts'
import { cellsCover, propertyCells } from './certification.ts'
import type { ClassFact } from './class_facts.ts'
import { KeyAdmission } from './key_admission.ts'

/**
 * Variables (keys-and-merging §5): `tx.css.variable(K)` materializes on a root of `K` whose dynamic template
 * `<root>-(--…)` takes it. Each root is tried with this probe variable; the compiler and the types read the same
 * probes through the same rule, so a key the types offer a variable for is one the compiler accepts (I8).
 */
export const PROBE_VARIABLE = '--tx-probe'

/** `<root>-(<variable>)`, under the state's theme prefix. */
export function rootTemplate(
    prefix: string | null,
    root: string,
    variable: string
): string {
    return `${prefix === null ? '' : `${prefix}:`}${root}-(${variable})`
}

/**
 * Whether a root's probe fact qualifies the root for a variable of `key` (aimed at `direction` for `tx.member`): it
 * has the key, reads the probe variable, and a contract that allows the key (or the direction) alone admits it.
 */
export function probeQualifies(
    fact: ClassFact,
    key: string,
    direction: string | null = null
): boolean {
    return (
        authoringKeyName(fact.key) === key &&
        fact.variables.includes(PROBE_VARIABLE) &&
        new KeyAdmission([direction ?? key]).refusal(fact) === null
    )
}

/**
 * The root a variable (or token) takes among the qualifying ones: the root whose probe's cells contain every other
 * probe's cells, or `null` when none does (keys-and-merging §5). Shared by the compiler and the types.
 *
 * Cells are the CSS-property cells and the helper variables the probe writes: roots that set one property through
 * different helpers color different layers (`shadow-*`, `inset-shadow-*`, `ring-*`, `inset-ring-*`, `ring-offset-*`
 * each write their own color variable), so none of them covers another, and `boxShadow` + a color is TX1263.
 */
export function widestRoot(
    qualifying: readonly { readonly root: string; readonly fact: ClassFact }[]
): string | null {
    const cells = qualifying.map((entry) => ({
        properties: propertyCells(entry.fact),
        helpers: helperCells(entry.fact),
    }))
    const index = cells.findIndex((candidate) =>
        cells.every(
            (other) =>
                cellsCover(candidate.properties, other.properties) &&
                [...other.helpers].every((cell) => candidate.helpers.has(cell))
        )
    )
    return index < 0 ? null : qualifying[index]!.root
}

/** The helper variables a class writes, each with its target (`|--tw-shadow-color`). */
function helperCells(fact: ClassFact): ReadonlySet<string> {
    const out = new Set<string>()
    for (const { target, cells } of fact.cells)
        for (const cell of cells)
            if (cell.startsWith('--')) out.add(`${target}|${cell}`)
    return out
}
