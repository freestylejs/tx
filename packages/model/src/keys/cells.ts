import { decodeCell } from '@tailwind-x/runtime/internal'
import { compareUtf8 } from '../text/utf8.ts'
import { longhandFootprint, TX_KEY_WRITING_MODES } from './writing_modes.ts'

export {
    CLASS_IMPORTANT,
    CLASS_NARROWABLE,
    CLASS_NARROWER,
    CLASS_UNCERTIFIED,
    cellModeMask,
    decodeCell,
    overlapModes,
} from '@tailwind-x/runtime/internal'

/**
 * Cells (keys-and-merging §4.2): the tokens a class writes, which the one
 * merge (`mergeAssignments` in @tailwind-x/runtime) compares. This module is
 * the one codec from declarations to the residual ABI's cell strings.
 */

const IDENTIFIER = /[A-Za-z_-]/u

/**
 * Whether a declared value only reads helper variables (keys-and-merging
 * §4.2): every token is a `var()` reference to a variable `isHelper` accepts,
 * a CSS function name, a comma, whitespace or a parenthesis. Such a
 * declaration is a link: it composes what other classes write.
 */
export function isLinkValue(
    value: string,
    isHelper: (variable: string) => boolean
): boolean {
    let referenced = false
    let index = 0
    while (index < value.length) {
        const char = value[index]!
        if (value.startsWith('var(', index)) {
            const match = /^var\(\s*(--[\w-]+)/u.exec(value.slice(index))
            if (!match || !isHelper(match[1]!)) return false
            referenced = true
            // Skip the whole reference, its fallback included.
            let depth = 0
            for (; index < value.length; index += 1) {
                if (value[index] === '(') depth += 1
                else if (value[index] === ')') {
                    depth -= 1
                    if (depth === 0) break
                }
            }
            index += 1
            continue
        }
        if (char === ' ' || char === ',' || char === '(' || char === ')') {
            index += 1
            continue
        }
        if (IDENTIFIER.test(char)) {
            let end = index
            while (end < value.length && /[\w-]/u.test(value[end]!)) end += 1
            // An identifier is only allowed as a function name.
            if (value[end] !== '(') return false
            index = end
            continue
        }
        return false
    }
    return referenced
}

export interface CellDeclaration {
    /** Canonical camelCase property, or a custom property (`--*`). */
    readonly property: string
    readonly link: boolean
}

/** The bounded memo of a declaration’s two inputs, without building a lookup string per class. */
const DIRECT_CELLS = new Map<string, readonly string[]>()
const LINK_CELLS = new Map<string, readonly string[]>()
const DECLARATION_CELLS_LIMIT = 8192

/**
 * The cell tokens a declaration writes (keys-and-merging §4.2), before path
 * qualification: a longhand that is the same in every writing mode once;
 * otherwise one `longhand@mode` per mode. Links append `~` to the same
 * physical cells as direct writes. Memoized; the
 * answer is frozen, because every caller shares it.
 */
export function declarationCells(
    declaration: CellDeclaration
): readonly string[] {
    const { property, link } = declaration
    const memo = link ? LINK_CELLS : DIRECT_CELLS
    let cells = memo.get(property)
    if (cells === undefined) {
        cells = Object.freeze(
            link
                ? declarationCells({ property, link: false }).map(
                      (cell) => cell + '~'
                  )
                : cellsOf(property)
        )
        if (memo.size >= DECLARATION_CELLS_LIMIT) memo.clear()
        memo.set(property, cells)
    }
    return cells
}

function cellsOf(property: string): readonly string[] {
    if (property.startsWith('--')) return [property]
    const perMode = TX_KEY_WRITING_MODES.map(
        (mode) => new Set(longhandFootprint(property, mode))
    )
    const longhands = new Set(perMode.flatMap((set) => [...set]))
    const cells: string[] = []
    for (const longhand of [...longhands].sort(compareUtf8)) {
        const modes = perMode.flatMap((set, mode) =>
            set.has(longhand) ? [mode] : []
        )
        if (modes.length === perMode.length) cells.push(longhand)
        else for (const mode of modes) cells.push(`${longhand}@${mode}`)
    }
    return cells
}

/** The cells of a class's declarations, deduplicated and sorted. */
export function classCells(
    declarations: readonly CellDeclaration[]
): readonly string[] {
    return unionCells(declarations.map(declarationCells))
}

const EMPTY_CELLS: readonly string[] = Object.freeze([])
const NORMALIZED = new WeakMap<readonly string[], readonly string[]>()

/** Normalize a shared footprint once; a frozen caller’s array need not itself be canonical. */
export function normalizedCells(
    footprint: readonly string[]
): readonly string[] {
    const known = NORMALIZED.get(footprint)
    if (known !== undefined) return known
    const normalized = normalize([footprint])
    if (!Object.isFrozen(footprint)) return normalized
    const cells =
        normalized.length === footprint.length &&
        normalized.every((cell, index) => cell === footprint[index])
            ? footprint
            : Object.freeze(normalized)
    NORMALIZED.set(footprint, cells)
    return cells
}

/** Deduplicate normalized footprints; direct writes replace links only in their modes. */
export function unionCells(
    footprints: Iterable<readonly string[]>
): readonly string[] {
    if (Array.isArray(footprints)) {
        if (footprints.length === 0) return EMPTY_CELLS
        const first = footprints[0]
        if (footprints.length === 1 && first !== undefined)
            return normalizedCells(first)
    }
    return normalize(footprints)
}

function normalize(footprints: Iterable<readonly string[]>): string[] {
    const bases = new Map<string, number>()
    for (const footprint of footprints)
        for (const cell of footprint) {
            const [base, bits] = decodeCell(cell)
            bases.set(base, (bases.get(base) ?? 0) | bits)
        }
    const cells: string[] = []
    const everyMode = (1 << TX_KEY_WRITING_MODES.length) - 1
    for (const [base, bits] of bases) {
        const direct = bits & everyMode
        const linked =
            (bits >> TX_KEY_WRITING_MODES.length) & everyMode & ~direct
        for (const [modes, suffix] of [
            [direct, ''],
            [linked, '~'],
        ] as const) {
            if (modes === everyMode) cells.push(base + suffix)
            else
                for (
                    let mode = 0;
                    mode < TX_KEY_WRITING_MODES.length;
                    mode += 1
                )
                    if (modes & (1 << mode))
                        cells.push(`${base}@${mode}${suffix}`)
        }
    }
    return cells.sort(compareUtf8)
}

class UnionNode {
    readonly next = new WeakMap<readonly string[], UnionNode>()
    cells: readonly string[] | undefined
}

/** Reuse unions of ordered frozen declaration footprints for the life of a catalogue. */
export class CellUnions {
    readonly #root = new UnionNode()

    union(footprints: readonly (readonly string[])[]): readonly string[] {
        if (footprints.length < 2) return unionCells(footprints)
        let node = this.#root
        for (const footprint of footprints) {
            let next = node.next.get(footprint)
            if (next === undefined) {
                if (!Object.isFrozen(footprint)) return unionCells(footprints)
                next = new UnionNode()
                node.next.set(footprint, next)
            }
            node = next
        }
        return (node.cells ??= Object.freeze(normalize(footprints)))
    }
}
