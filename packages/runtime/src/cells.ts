/**
 * The one merge of tailwind-x (docs/reference/keys-and-merging.md §4): last
 * write wins, class by class. The runtime, the compiler's static fold and
 * the package linker all merge through `mergeAssignments`, so they cannot
 * disagree.
 *
 * This file ships in every application bundle (size_budget.test.ts): state is
 * kept in tuples and bit fields, because a minifier keeps property names.
 */

/** Class flags (keys-and-merging §4.3, §8). */
export const CLASS_IMPORTANT = 1 as const
export const CLASS_NARROWER = 2 as const
export const CLASS_NARROWABLE = 4 as const
export const CLASS_UNCERTIFIED = 8 as const

/**
 * One class of an assignment: its candidate, its cells and its flags. A cell
 * is a path-qualified token (`mergeCellKey`): a physical longhand or a helper
 * variable (`paddingTop`, `--tw-shadow`), a longhand in one writing mode
 * (`paddingLeft@3`), or a link (`boxShadow~`, `paddingLeft@3~`).
 */
export type MergeClass = readonly [
    candidate: string,
    cells: readonly string[],
    flags: number,
]

/**
 * One assignment: a path-qualified key (`null` for markers and verbatim
 * utilities, which are only appended), its classes, and the stylesheet origin
 * of a precompiled package's bundles (absent for the entry's own stylesheet).
 */
export type MergeAssignment = readonly [
    key: string | null,
    classes: readonly MergeClass[],
    origin?: string,
]

// A footprint maps each qualified base to direct modes (bits 0–5), linked
// modes (6–11), and a helper flag. A direct write takes precedence in its modes.
const MODES = 63
const HELPER = 4096

/** Decode one cell, before or after path qualification. */
export function decodeCell(cell: string): readonly [string, number] {
    let end = cell.length
    const link = cell[end - 1] === '~'
    if (link) end -= 1
    const mode = cell.charCodeAt(end - 1) - 48
    const specific = cell[end - 2] === '@' && mode >= 0 && mode < 6
    const modes = specific ? 1 << mode : MODES
    return [cell.slice(0, specific ? end - 2 : end), link ? modes << 6 : modes]
}

/** Modes covered by a cell mask, direct or linked. */
export const cellModeMask = (bits: number): number =>
    (bits | (bits >> 6)) & MODES

/** Common modes, excluding modes where both classes only link. */
export const overlapModes = (a: number, b: number): number =>
    cellModeMask(a) & cellModeMask(b) & (a | b)

type Footprint = ReadonlyMap<string, number>

const FOOTPRINTS = new WeakMap<readonly string[], Footprint>()
// oxlint-disable-next-line no-control-regex -- U+001F separates a cell's path from its base (residual ABI).
const CUSTOM_PROPERTY = /(?:^|[\x1f|])--[^\x1f|]*$/

function footprintOf(cells: readonly string[]): Footprint {
    let footprint = FOOTPRINTS.get(cells) as Map<string, number> | undefined
    if (footprint) return footprint
    footprint = new Map()
    for (const cell of cells) {
        const [base, bits] = decodeCell(cell)
        footprint.set(base, (footprint.get(base) ?? 0) | bits)
    }
    for (const [base, bits] of footprint)
        if (CUSTOM_PROPERTY.test(base)) footprint.set(base, bits | HELPER)
    FOOTPRINTS.set(cells, footprint)
    return footprint
}

/** Whether two classes write a base in a common writing mode, links aside. */
function overlaps(later: Footprint, earlier: Footprint): boolean {
    for (const [base, bits] of later) {
        const other = earlier.get(base)
        if (other !== undefined && overlapModes(bits, other)) return true
    }
    return false
}

/**
 * Whether `outer` writes every base of `inner` in every mode `inner` does.
 * Cover between classes compares CSS properties only (`helpers` false): a
 * helper variable overlaps like any cell, but writing one more of them does
 * not make a class wider (`leading-8` narrows `text-sm/6`).
 */
function within(inner: Footprint, outer: Footprint, helpers: boolean): boolean {
    for (const [base, bits] of inner) {
        if (!helpers && bits & HELPER) continue
        const modes = cellModeMask(bits)
        if ((cellModeMask(outer.get(base) ?? 0) & modes) !== modes) return false
    }
    return true
}

/** Whether the later class's flags win the cascade over the earlier one's. */
const beats = (later: number, earlier: number): boolean =>
    !((later | earlier) & CLASS_UNCERTIFIED) &&
    ((later ^ earlier) & CLASS_IMPORTANT
        ? (later & CLASS_IMPORTANT) > 0
        : (later & CLASS_NARROWER) > 0 && (earlier & CLASS_NARROWABLE) > 0)

/**
 * A class still in the merge: the class, its footprint, its assignment's key
 * and origin, the cells later narrowing classes took, and whether it survives.
 */
type Live = [
    value: MergeClass,
    footprint: Footprint,
    key: string | null,
    origin: string | undefined,
    taken: Map<string, number> | undefined,
    alive: boolean,
]

/**
 * Merge assignments given in write order (keys-and-merging §4.1). For each
 * later assignment and each surviving earlier class: the same key removes it;
 * otherwise a later class that overlaps it removes it unless it narrows it,
 * and an earlier class whose every cell later narrowing classes took is
 * removed. Classes of one assignment never remove each other. Returns the
 * surviving assignments in order: one whose classes all survive as given,
 * one that lost some with its survivors, and none for one that lost all.
 * `unbeaten` (compile time only) hears each earlier class removed whole
 * because a later class that only narrows it cannot beat it (TX1213).
 */
export function mergeAssignments(
    assignments: readonly MergeAssignment[],
    unbeaten?: (earlier: MergeClass, later: MergeClass) => void
): MergeAssignment[] {
    const live: Live[] = []
    const rows = assignments.map(([key, classes, origin]) => {
        const row = classes.map((value): Live => [
            value,
            footprintOf(value[1]),
            key,
            origin,
            undefined,
            true,
        ])
        if (key !== null)
            for (const earlier of live) {
                if (!earlier[5] || earlier[2] === null) continue
                if (earlier[2] === key) {
                    earlier[5] = false
                    continue
                }
                for (const [value, footprint] of row) {
                    if (!overlaps(footprint, earlier[1])) continue
                    if (
                        origin === earlier[3] &&
                        within(footprint, earlier[1], false) &&
                        !within(earlier[1], footprint, false)
                    ) {
                        if (beats(value[2], earlier[0][2])) {
                            const taken = (earlier[4] ??= new Map())
                            for (const [base, bits] of footprint)
                                taken.set(base, (taken.get(base) ?? 0) | bits)
                            continue
                        }
                        unbeaten?.(earlier[0], value)
                    }
                    earlier[5] = false
                    break
                }
                if (
                    earlier[5] &&
                    earlier[4] &&
                    within(earlier[1], earlier[4], true)
                )
                    earlier[5] = false
            }
        live.push(...row)
        return row
    })
    return assignments.flatMap((assignment, index): MergeAssignment[] => {
        const kept = rows[index]!.filter((entry) => entry[5]).map(
            (entry) => entry[0]
        )
        if (kept.length === assignment[1].length) return [assignment]
        if (kept.length === 0) return []
        return [
            assignment[2] === undefined
                ? [assignment[0], kept]
                : [assignment[0], kept, assignment[2]],
        ]
    })
}
