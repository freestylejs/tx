import type { Range } from '@tailwind-x/frontend'
import { BundleCheck, type BundleMember } from '@tailwind-x/model'
import {
    CLASS_IMPORTANT,
    CLASS_NARROWABLE,
    CLASS_NARROWER,
    CLASS_UNCERTIFIED,
    cellModeMask,
    decodeCell,
    overlapModes,
} from '@tailwind-x/model'
import {
    type MergeAssignment,
    type MergeClass,
} from '@tailwind-x/runtime/merge'
import type { ModuleDiagnostics } from './diagnostics.ts'
import type { UsedClass } from './facts.ts'

/** A class of a write, where it is written. */
export interface PlacedClass {
    readonly used: UsedClass
    readonly range: Range
}

/** The fields a write's diagnostics carry. */
export interface WriteFields {
    readonly styleName: string
    readonly key: string
    readonly variantPath: readonly string[]
}

/**
 * TX1211 (keys-and-merging §4.7): the classes of one array value, grouped by path as the builder groups them, must not
 * collide. `orders` is the bundle's stylesheet order from the host (`FactSource.order`); without it no narrowing is
 * certified.
 */
export function reportBundleCollisions(
    classes: readonly PlacedClass[],
    orders: ReadonlyMap<string, bigint | null> | undefined,
    diagnostics: ModuleDiagnostics,
    fields: WriteFields
): void {
    const groups = new Map<string, PlacedClass[]>()
    for (const placed of classes) {
        const key = placed.used.fact.key
        if (key.kind === 'utilities' && key.reason === 'marker') continue
        const id = JSON.stringify([
            placed.used.variants,
            placed.used.fact.target,
        ])
        const group = groups.get(id)
        if (group) group.push(placed)
        else groups.set(id, [placed])
    }
    const check = new BundleCheck((candidate) => orders?.get(candidate) ?? null)
    for (const group of groups.values()) {
        if (group.length < 2) continue
        const members = group.map(({ used }): BundleMember => ({
            candidate: used.candidate,
            fact: used.fact,
            important: used.important,
        }))
        for (const collision of check.collisions(members)) {
            const second = group.find(
                (placed) => placed.used.candidate === collision.second
            )!
            const message =
                collision.reason === 'unbeaten'
                    ? `"${collision.narrower}" narrows ${quoteOther(collision, collision.narrower!)} in one array value but cannot win the cascade on your Tailwind, so ${collision.property} would depend on an order the array does not have.`
                    : `"${collision.first}" and "${collision.second}" both set ${collision.property} in one array value: the array has no order, so the stylesheet would decide.`
            diagnostics.add('TX1211', message, second.range, {
                ...fields,
                candidate: collision.second,
                suggestedResolution:
                    'Keep one of the two classes, or write the one that should win in a later field or a later style.',
            })
        }
    }
}

const quoteOther = (
    collision: { readonly first: string; readonly second: string },
    narrower: string
): string =>
    `"${collision.first === narrower ? collision.second : collision.first}"`

/** A class a later class only narrows but cannot beat, which the merge removes whole (TX1213). */
export interface UnbeatenPair {
    readonly earlier: MergeClass
    readonly later: MergeClass
}

const HELPER = 4096
// oxlint-disable-next-line no-control-regex -- U+001F separates a cell's path from its base (residual ABI).
const CUSTOM_PROPERTY = /(?:^|[\x1f|])--[^\x1f|]*$/u

type Footprint = ReadonlyMap<string, number>

interface DecodedCell {
    readonly base: string
    readonly bits: number
}

const DECODED_CELLS = new Map<string, DecodedCell>()
const DECODED_CELLS_LIMIT = 65_536
const FOOTPRINTS = new WeakMap<readonly string[], Footprint>()

function decodedOf(cell: string): DecodedCell {
    let decoded = DECODED_CELLS.get(cell)
    if (decoded === undefined) {
        if (DECODED_CELLS.size >= DECODED_CELLS_LIMIT) DECODED_CELLS.clear()
        const [base, rawBits] = decodeCell(cell)
        const bits =
            base.includes('--') && CUSTOM_PROPERTY.test(base)
                ? rawBits | HELPER
                : rawBits
        decoded = { base, bits }
        DECODED_CELLS.set(cell, decoded)
    }
    return decoded
}

function footprintOf(cells: readonly string[]): Footprint {
    const footprint = FOOTPRINTS.get(cells)
    if (footprint !== undefined) return footprint
    const built = new Map<string, number>()
    for (const cell of cells) {
        const { base, bits } = decodedOf(cell)
        built.set(base, (built.get(base) ?? 0) | bits)
    }
    FOOTPRINTS.set(cells, built)
    return built
}

function overlaps(later: Footprint, earlier: Footprint): boolean {
    for (const [base, bits] of later) {
        const other = earlier.get(base)
        if (other !== undefined && overlapModes(bits, other)) return true
    }
    return false
}

function within(inner: Footprint, outer: Footprint, helpers: boolean): boolean {
    for (const [base, bits] of inner) {
        if (!helpers && bits & HELPER) continue
        const modes = cellModeMask(bits)
        if ((cellModeMask(outer.get(base) ?? 0) & modes) !== modes) return false
    }
    return true
}

const beats = (later: number, earlier: number): boolean =>
    !((later | earlier) & CLASS_UNCERTIFIED) &&
    ((later ^ earlier) & CLASS_IMPORTANT
        ? (later & CLASS_IMPORTANT) > 0
        : (later & CLASS_NARROWER) > 0 && (earlier & CLASS_NARROWABLE) > 0)

type Live = [
    value: MergeClass,
    footprint: Footprint,
    key: string | null,
    origin: string | undefined,
    taken: Map<string, number> | undefined,
    alive: boolean,
    order: number,
]

function indexLive(map: Map<string, Live[]>, key: string, entry: Live): void {
    const list = map.get(key)
    if (list !== undefined) list.push(entry)
    else map.set(key, [entry])
}

/**
 * Indexed O(N) compile-time equivalent of `mergeAssignments` (`runtime/src/cells.ts`): indexes live entries by
 * assignment key and cell base so non-overlapping styles never scan earlier entries quadratically, while visiting every
 * overlapping earlier entry in exact write order.
 */
function mergeAssignmentsIndexed(
    assignments: readonly MergeAssignment[],
    unbeaten?: (earlier: MergeClass, later: MergeClass) => void
): MergeAssignment[] {
    if (assignments.length <= 1) return [...assignments]
    const byKey = new Map<string, Live[]>()
    const byBase = new Map<string, Live[]>()
    let nextOrder = 0
    const rows: Live[][] = []
    for (const [key, classes, origin] of assignments) {
        const row: Live[] = classes.map((value): Live => [
            value,
            footprintOf(value[1]),
            key,
            origin,
            undefined,
            true,
            nextOrder++,
        ])
        rows.push(row)
        if (key === null) continue
        const sameKey = byKey.get(key)
        if (sameKey !== undefined) {
            for (const earlier of sameKey) earlier[5] = false
            byKey.delete(key)
        }
        let first: Live | undefined
        let many: Set<Live> | undefined
        for (const [, footprint] of row)
            for (const [base] of footprint) {
                const list = byBase.get(base)
                if (list === undefined) continue
                for (const earlier of list) {
                    if (!earlier[5]) continue
                    if (first === undefined) first = earlier
                    else if (first !== earlier) {
                        many ??= new Set([first])
                        many.add(earlier)
                    }
                }
            }
        const candidates =
            many !== undefined
                ? [...many].sort((left, right) => left[6] - right[6])
                : first !== undefined
                  ? [first]
                  : undefined
        if (candidates !== undefined)
            for (const earlier of candidates) {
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
        for (const entry of row) {
            indexLive(byKey, key, entry)
            for (const [base] of entry[1]) indexLive(byBase, base, entry)
        }
    }
    const result: MergeAssignment[] = []
    for (let index = 0; index < assignments.length; index += 1) {
        const assignment = assignments[index]!
        const row = rows[index]!
        let keptCount = 0
        for (const entry of row) if (entry[5]) keptCount += 1
        if (keptCount === assignment[1].length) result.push(assignment)
        else if (keptCount > 0) {
            const kept: MergeClass[] = []
            for (const entry of row) if (entry[5]) kept.push(entry[0])
            result.push(
                assignment[2] === undefined
                    ? [assignment[0], kept]
                    : [assignment[0], kept, assignment[2]]
            )
        }
    }
    return result
}

/** The surviving candidates of merged bundles, in order, deduplicated (same output as `runtime/src/merge.ts`). */
export function candidatesOfMerged(
    bundles: readonly MergeAssignment[]
): string {
    const seen = new Set<string>()
    const parts: string[] = []
    for (const [, classes] of bundles)
        for (const [candidate] of classes) {
            if (seen.has(candidate)) continue
            seen.add(candidate)
            parts.push(candidate)
        }
    return parts.join(' ')
}

/**
 * The one merge (`mergeAssignments`) with the pairs it removes whole because the later class's narrowing is not
 * certified: both of one importance (an earlier `!` class is never beaten by order). Each pair once.
 */
export function mergeNoting(assignments: readonly MergeAssignment[]): {
    readonly merged: MergeAssignment[]
    readonly unbeaten: readonly UnbeatenPair[]
} {
    const unbeaten: UnbeatenPair[] = []
    const seen = new Set<string>()
    const merged = mergeAssignmentsIndexed(assignments, (earlier, later) => {
        if (
            !((earlier[2] | later[2]) & CLASS_UNCERTIFIED) &&
            (earlier[2] ^ later[2]) & CLASS_IMPORTANT
        )
            return
        const id = `${earlier[0]}\u0000${later[0]}`
        if (seen.has(id)) return
        seen.add(id)
        unbeaten.push({ earlier, later })
    })
    return { merged, unbeaten }
}

/** The TX1213 message for a pair. */
export function unbeatenMessage(pair: UnbeatenPair): string {
    return `"${pair.later[0]}" only narrows "${pair.earlier[0]}", but your Tailwind's stylesheet order is not certified to let it win: "${pair.earlier[0]}" is removed whole.`
}

export const UNBEATEN_RESOLUTION =
    'Nothing is required. To keep what the earlier class sets, write those properties under their own keys instead.'
