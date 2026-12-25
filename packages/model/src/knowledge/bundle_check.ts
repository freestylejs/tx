import { cellModeMask, decodeCell, overlapModes } from '../keys/cells.ts'
import { TX_KEY_WRITING_MODES } from '../keys/writing_modes.ts'
import type { ClassFact, FactDeclaration } from './class_facts.ts'
import { referencedVariables } from './declarations.ts'

/**
 * Bundles (keys-and-merging §4.7): a key's array value is one unordered write, so two of its classes at one path must
 * not decide a longhand or a helper variable between them by an order the bundle does not have (TX1211). They collide
 * when, at the same target and condition, in some writing mode, they set the same longhand or helper variable to
 * different values, unless one links to what only the other writes, a reset modifier is certified to win, or one
 * strictly narrows the other and wins the cascade on the installed Tailwind.
 */

/** A class of one bundle at one path. */
export interface BundleMember {
    /** As written, variants and `!` included. */
    readonly candidate: string
    readonly fact: ClassFact
    /** Written with `!`. */
    readonly important: boolean | null
}

/** Two classes of a bundle whose result would depend on their order (TX1211). */
export interface BundleCollision {
    /** In bundle order. */
    readonly first: string
    readonly second: string
    /** The longhand or helper variable they both set, as a key names it (`paddingTop`, `--tw-shadow`). */
    readonly property: string
    /** `competes`: neither only narrows the other. `unbeaten`: `narrower` narrows the other but cannot win. */
    readonly reason: 'competes' | 'unbeaten'
    readonly narrower: string | null
}

/** One base a class writes at a target and condition: its modes, its value per mode, and how it writes it. */
interface Slot {
    readonly base: string
    bits: number
    readonly values: string[]
    readonly helper: boolean
}

/** What one class writes, by `target`, condition and base. */
class Writes {
    readonly slots = new Map<string, Slot>()
    readonly reads = new Set<string>()
    readonly writes = new Set<string>()

    constructor(fact: ClassFact) {
        for (const declaration of fact.declarations) this.#add(declaration)
    }

    #add(declaration: FactDeclaration): void {
        for (const variable of referencedVariables(declaration.value))
            this.reads.add(variable)
        const helper = declaration.property.startsWith('--')
        if (helper) this.writes.add(declaration.property)
        const place = `${declaration.target}\u0000${declaration.condition}\u0000`
        for (const cell of declaration.cells) {
            const [base, bits] = decodeCell(cell)
            const modes = cellModeMask(bits)
            const id = place + base
            let slot = this.slots.get(id)
            if (!slot) {
                slot = { base, bits: 0, values: [], helper }
                this.slots.set(id, slot)
            }
            // Direct writes take precedence over links in their modes.
            slot.bits |= bits
            for (let mode = 0; mode < TX_KEY_WRITING_MODES.length; mode += 1)
                if (modes & (1 << mode)) slot.values[mode] = declaration.value
        }
    }

    /** The CSS-property slots in `mode` (helper variables are never compared for cover). */
    propertySlots(mode: number): Set<string> {
        const out = new Set<string>()
        for (const [id, slot] of this.slots)
            if (!slot.helper && cellModeMask(slot.bits) & (1 << mode))
                out.add(id)
        return out
    }
}

/** A base both classes set to different values, in some mode. */
interface Conflict {
    readonly id: string
    readonly base: string
    readonly helper: boolean
}

/**
 * Checks bundles against the installed Tailwind's order of their classes. `order` gives a candidate's position in one
 * `getClassOrder` over its bundle, or `null` when Tailwind gives it none.
 */
export class BundleCheck {
    readonly #order: (candidate: string) => bigint | null

    constructor(order: (candidate: string) => bigint | null) {
        this.#order = order
    }

    /** Every colliding pair of one path's classes, in bundle order; markers and duplicates aside. */
    collisions(members: readonly BundleMember[]): BundleCollision[] {
        const writes = members.map((member) => new Writes(member.fact))
        const out: BundleCollision[] = []
        for (let left = 0; left < members.length; left += 1)
            for (let right = left + 1; right < members.length; right += 1) {
                const collision = this.#pair(
                    members[left]!,
                    writes[left]!,
                    members[right]!,
                    writes[right]!
                )
                if (collision) out.push(collision)
            }
        return out
    }

    #pair(
        a: BundleMember,
        aw: Writes,
        b: BundleMember,
        bw: Writes
    ): BundleCollision | null {
        if (a.candidate === b.candidate) return null
        const conflicts = conflictsOf(
            aw,
            bw,
            a.important === null ||
                b.important === null ||
                a.important !== b.important
        )
        if (conflicts.length === 0 || linked(aw, bw) || linked(bw, aw))
            return null
        const open = conflicts.filter(
            (conflict) =>
                !conflict.helper || !this.#resetWins(conflict, a, aw, b, bw)
        )
        if (open.length === 0) return null
        const collision = (
            reason: BundleCollision['reason'],
            narrower: string | null
        ): BundleCollision => ({
            first: a.candidate,
            second: b.candidate,
            property: open[0]!.base,
            reason,
            narrower,
        })
        // A helper variable both write is never resolved by narrowing.
        if (open.some((conflict) => conflict.helper))
            return collision('competes', null)
        const narrowing = narrows(bw, aw)
            ? ([b, a] as const)
            : narrows(aw, bw)
              ? ([a, b] as const)
              : null
        if (narrowing === null) return collision('competes', null)
        const [narrower, wider] = narrowing
        return this.#wins(narrower, wider)
            ? null
            : collision('unbeaten', narrower.candidate)
    }

    /** A helper conflict of a reset modifier: one writes the variable it reads, the other only writes it and wins. */
    #resetWins(
        conflict: Conflict,
        a: BundleMember,
        aw: Writes,
        b: BundleMember,
        bw: Writes
    ): boolean {
        const variable = conflict.base
        const aReads = aw.reads.has(variable)
        const bReads = bw.reads.has(variable)
        if (aReads === bReads) return false
        return aReads ? this.#wins(b, a) : this.#wins(a, b)
    }

    /** Whether `later` beats `earlier` in the cascade: importance first, else the installed Tailwind's order. */
    #wins(later: BundleMember, earlier: BundleMember): boolean {
        if (later.important === null || earlier.important === null) return false
        if (later.important !== earlier.important) return later.important
        const after = this.#order(later.candidate)
        const before = this.#order(earlier.candidate)
        return after !== null && before !== null && after > before
    }
}

/** The bases both write in a common mode with different values (or importance), two links of one property aside. */
function conflictsOf(
    aw: Writes,
    bw: Writes,
    importanceDiffers: boolean
): Conflict[] {
    const out: Conflict[] = []
    for (const [id, slot] of aw.slots) {
        const other = bw.slots.get(id)
        if (!other) continue
        const common = overlapModes(slot.bits, other.bits)
        for (let mode = 0; mode < TX_KEY_WRITING_MODES.length; mode += 1) {
            if (!(common & (1 << mode))) continue
            if (importanceDiffers || slot.values[mode] !== other.values[mode]) {
                out.push({ id, base: slot.base, helper: slot.helper })
                break
            }
        }
    }
    return out
}

/** `reader` reads a custom property only `writer` writes (`from-*` reads the via stops `via-*` writes). */
function linked(reader: Writes, writer: Writes): boolean {
    for (const variable of reader.reads)
        if (writer.writes.has(variable) && !reader.writes.has(variable))
            return true
    return false
}

/** `inner` strictly narrows `outer`: in every mode where their CSS properties meet, `outer`'s strictly contain them. */
function narrows(inner: Writes, outer: Writes): boolean {
    let met = false
    for (let mode = 0; mode < TX_KEY_WRITING_MODES.length; mode += 1) {
        const narrow = inner.propertySlots(mode)
        const wide = outer.propertySlots(mode)
        if (![...narrow].some((id) => wide.has(id))) continue
        met = true
        if (narrow.size >= wide.size) return false
        for (const id of narrow) if (!wide.has(id)) return false
    }
    return met
}
