import {
    CLASS_NARROWABLE,
    CLASS_NARROWER,
    CLASS_UNCERTIFIED,
    cellModeMask,
    decodeCell,
} from '../keys/cells.ts'
import { compareUtf8 } from '../text/utf8.ts'
import type { ClassFact } from './class_facts.ts'
import { rankSafeForDeclarations } from './rank_safety.ts'

/**
 * Certification (keys-and-merging §4.3): a later class narrows an earlier one
 * only when the installed Tailwind's stylesheet lets it win. Catalogue
 * classes are grouped by key and CSS-property cells; a class is compared
 * with the groups of other keys whose cells strictly contain its own, or that
 * its own strictly contain.
 */

/** CSS-property cells by base (a foreign target qualifies it) as writing-mode masks. */
export type PropertyCells = ReadonlyMap<string, number>

/** The CSS-property cells of a class: custom properties overlap but are never compared for cover. */
export function propertyCells(fact: ClassFact): PropertyCells {
    const cells = new Map<string, number>()
    for (const { target, cells: list } of fact.cells) {
        const qualifier = target === '' ? '' : `@${target}|`
        for (const cell of list) {
            if (cell.startsWith('--')) continue
            const [base, bits] = decodeCell(cell)
            const mask = cellModeMask(bits)
            const name = `${qualifier}${base}`
            cells.set(name, (cells.get(name) ?? 0) | mask)
        }
    }
    return cells
}

/**
 * Rank only proves the cascade for unconditional root declarations. The
 * residual certificate is per class (not per pair), so every potential write
 * must satisfy that proof before the class can carry either rank flag.
 */
export function rankUnsafeFlag(fact: ClassFact): number {
    return rankSafeForDeclarations(fact.declarations) ? 0 : CLASS_UNCERTIFIED
}

/** The key a class is certified under: each `utilities` class is its own key. */
export function certificationKey(fact: ClassFact): string {
    return fact.key.kind === 'key'
        ? fact.key.key
        : `utilities.${fact.candidate}`
}

/** Group ids by cells map: an entry's cells are one map for its life, and Level 1's are shared by every index. */
const CELLS_IDS = new WeakMap<PropertyCells, string>()

function cellsId(cells: PropertyCells): string {
    let id = CELLS_IDS.get(cells)
    if (id === undefined) {
        id = [...cells]
            .sort(([left], [right]) => compareUtf8(left, right))
            .map(([base, mask]) => `${base}:${mask}`)
            .join(';')
        CELLS_IDS.set(cells, id)
    }
    return id
}

/** Whether `outer` holds every cell of `inner`, in every mode: the widest probe chooses a root (keys-and-merging §5). */
export function cellsCover(
    outer: PropertyCells,
    inner: PropertyCells
): boolean {
    return covered(inner, outer)
}

/** Whether every cell of `inner`, in every mode, is a cell of `outer`. */
function covered(inner: PropertyCells, outer: PropertyCells): boolean {
    for (const [base, mask] of inner) {
        const other = outer.get(base)
        if (other === undefined || (other & mask) !== mask) return false
    }
    return true
}

/** One catalogue class as certification reads it. */
export interface CertificationEntry {
    readonly candidate: string
    readonly key: string
    /** Null when declaration scope cannot prove narrowing; otherwise the CSS-property cells. */
    readonly cells: PropertyCells | null
    /** Its position in the stylesheet's order. */
    readonly rank: bigint
}

/**
 * The classes a class is compared with: of another key, the latest-sorting
 * one whose cells strictly contain its own, and the earliest-sorting one whose
 * cells its own strictly contain.
 */
export interface CertificationBounds {
    readonly widerLast: string | null
    readonly narrowerFirst: string | null
}

/** A catalogue pair against the order narrowing needs. */
export interface UncertifiedPair {
    readonly wider: string
    readonly narrower: string
}

interface Group {
    readonly key: string
    readonly cells: PropertyCells
    first: CertificationEntry
    last: CertificationEntry
}

interface Extremes {
    readonly widerLast: CertificationEntry | null
    readonly narrowerFirst: CertificationEntry | null
}

/** The certification index of one stylesheet's catalogue. */
export class CertificationIndex {
    readonly #groups = new Map<string, Group>()
    readonly #posting = new Map<string, Group[]>()
    readonly #known = new Map<string, Extremes>()
    readonly #entries: readonly CertificationEntry[]

    constructor(entries: readonly CertificationEntry[]) {
        this.#entries = entries
        for (const entry of entries) {
            if (entry.cells === null || entry.cells.size === 0) continue
            const id = `${entry.key}\u0000${cellsId(entry.cells)}`
            const group = this.#groups.get(id)
            if (!group)
                this.#groups.set(id, {
                    key: entry.key,
                    cells: entry.cells,
                    first: entry,
                    last: entry,
                })
            else {
                if (entry.rank < group.first.rank) group.first = entry
                if (entry.rank > group.last.rank) group.last = entry
            }
        }
        for (const group of this.#groups.values())
            for (const base of group.cells.keys()) {
                const list = this.#posting.get(base)
                if (list) list.push(group)
                else this.#posting.set(base, [group])
            }
    }

    /** Distinct (key, cells) groups of catalogue classes that write a CSS property. */
    get groups(): number {
        return this.#groups.size
    }

    #extremes(key: string, cells: PropertyCells): Extremes {
        const id = `${key}\u0000${cellsId(cells)}`
        const cached = this.#known.get(id)
        if (cached) return cached
        let widerLast: CertificationEntry | null = null
        let narrowerFirst: CertificationEntry | null = null
        // A wider group writes every base of these cells: scan the rarest list.
        let rarest: readonly Group[] | null = null
        for (const base of cells.keys()) {
            const list = this.#posting.get(base) ?? []
            if (rarest === null || list.length < rarest.length) rarest = list
        }
        for (const wide of rarest ?? []) {
            if (
                wide.key === key ||
                !covered(cells, wide.cells) ||
                covered(wide.cells, cells)
            )
                continue
            if (widerLast === null || wide.last.rank > widerLast.rank)
                widerLast = wide.last
        }
        // A narrower group writes only bases of these cells.
        const seen = new Set<Group>()
        for (const base of cells.keys())
            for (const narrow of this.#posting.get(base) ?? []) {
                if (seen.has(narrow)) continue
                seen.add(narrow)
                if (
                    narrow.key === key ||
                    !covered(narrow.cells, cells) ||
                    covered(cells, narrow.cells)
                )
                    continue
                if (
                    narrowerFirst === null ||
                    narrow.first.rank < narrowerFirst.rank
                )
                    narrowerFirst = narrow.first
            }
        const extremes = { widerLast, narrowerFirst }
        this.#known.set(id, extremes)
        return extremes
    }

    /** The classes a class of this key and these cells is compared with. */
    bounds(key: string, cells: PropertyCells): CertificationBounds {
        if (cells.size === 0) return { widerLast: null, narrowerFirst: null }
        const { widerLast, narrowerFirst } = this.#extremes(key, cells)
        return {
            widerLast: widerLast?.candidate ?? null,
            narrowerFirst: narrowerFirst?.candidate ?? null,
        }
    }

    /** The flags of a catalogue entry, from catalogue ranks. */
    flagsOf(entry: CertificationEntry): number {
        if (entry.cells === null) return CLASS_UNCERTIFIED
        if (entry.cells.size === 0) return 0
        const { widerLast, narrowerFirst } = this.#extremes(
            entry.key,
            entry.cells
        )
        return (
            (widerLast === null || entry.rank > widerLast.rank
                ? CLASS_NARROWER
                : 0) |
            (narrowerFirst === null || entry.rank < narrowerFirst.rank
                ? CLASS_NARROWABLE
                : 0)
        )
    }

    /** For each rank violation among eligible classes, the extreme pair that breaks it. */
    uncertified(): readonly UncertifiedPair[] {
        const pairs = new Map<string, UncertifiedPair>()
        for (const entry of this.#entries) {
            if (entry.cells === null || entry.cells.size === 0) continue
            const { widerLast, narrowerFirst } = this.#extremes(
                entry.key,
                entry.cells
            )
            if (widerLast !== null && widerLast.rank > entry.rank)
                pairs.set(`${widerLast.candidate}\u0000${entry.candidate}`, {
                    wider: widerLast.candidate,
                    narrower: entry.candidate,
                })
            if (narrowerFirst !== null && narrowerFirst.rank < entry.rank)
                pairs.set(
                    `${entry.candidate}\u0000${narrowerFirst.candidate}`,
                    {
                        wider: entry.candidate,
                        narrower: narrowerFirst.candidate,
                    }
                )
        }
        return [...pairs.values()].sort(
            (left, right) =>
                compareUtf8(left.wider, right.wider) ||
                compareUtf8(left.narrower, right.narrower)
        )
    }
}

/**
 * The flags of a class placed among its bounds by the stylesheet's order
 * (`rank` of the class and of each bound in one ordering).
 */
export function flagsFromOrder(
    rank: bigint,
    bounds: CertificationBounds,
    rankOf: (candidate: string) => bigint | null
): number {
    const after = (other: string | null): boolean => {
        if (other === null) return true
        const otherRank = rankOf(other)
        return otherRank !== null && rank > otherRank
    }
    const before = (other: string | null): boolean => {
        if (other === null) return true
        const otherRank = rankOf(other)
        return otherRank !== null && rank < otherRank
    }
    return (
        (after(bounds.widerLast) ? CLASS_NARROWER : 0) |
        (before(bounds.narrowerFirst) ? CLASS_NARROWABLE : 0)
    )
}
