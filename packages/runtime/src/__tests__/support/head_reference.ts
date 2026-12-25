import type {
    ResidualStyleBundle,
    ResidualStyleHandle,
} from '../../residual_types.ts'
import { compareUtf8Bytes } from '../../utf8.ts'

/**
 * The merge semantics written plainly from docs/reference/keys-and-merging.md
 * §4.1 to §4.3, as a differential reference: no identity cache, no fast path,
 * an explicit stack walk, and an explicit set of (property, writing mode)
 * slots per class. It deliberately imports nothing from `src/cells.ts` or
 * `src/merge.ts`; only the shape types and the string comparator. A value
 * that is not a generated handle or variable binding adds nothing; nothing
 * composed is the empty handle.
 */

export interface VariableBinding {
    readonly __txVariable: 1
    readonly name: `--${string}`
    readonly value: string | number
}

export type StyleInput =
    | ResidualStyleHandle
    | VariableBinding
    | false
    | null
    | undefined
    | readonly StyleInput[]

// ---------------------------------------------------------------- slots ----

/** Flags of a class (§4.3, §8). */
const IMPORTANT = 1
const NARROWER = 2
const NARROWABLE = 4

const MODES = [0, 1, 2, 3, 4, 5] as const

/**
 * What a class writes, as slots. A slot is a property in one writing mode.
 * `written` holds the slots the class declares, `linked` the slots it only
 * reads through a link (§4.2). `property` names the cell's property as the
 * cell spells it: a path (`…\u001f`) and a target (`…|`) qualify it, and a
 * name that begins with `--` is a helper variable.
 */
interface Slots {
    readonly written: Set<string>
    readonly linked: Set<string>
}

const slot = (property: string, mode: number): string => `${property}#${mode}`

function slotsOf(cells: readonly string[]): Slots {
    const written = new Set<string>()
    const linked = new Set<string>()
    for (const cell of cells) {
        const isLink = cell.endsWith('~')
        const target = isLink ? linked : written
        const property = isLink ? cell.slice(0, -1) : cell
        const logical = /^(.*)@([0-5])$/u.exec(property)
        if (logical !== null) {
            target.add(slot(logical[1]!, Number(logical[2])))
            continue
        }
        for (const mode of MODES) target.add(slot(property, mode))
    }
    // A property the class writes itself is no link in that mode.
    for (const entry of written) linked.delete(entry)
    return { written, linked }
}

/** The property of a slot, and whether it names a helper variable. */
function propertyOf(entry: string): string {
    return entry.slice(0, entry.lastIndexOf('#'))
}

function isHelperVariable(entry: string): boolean {
    const property = propertyOf(entry)
    const name = property.slice(
        Math.max(property.lastIndexOf('\u001f'), property.lastIndexOf('|')) + 1
    )
    return name.startsWith('--')
}

const hasSlot = (slots: Slots, entry: string): boolean =>
    slots.written.has(entry) || slots.linked.has(entry)

/**
 * Two classes overlap when they share a slot, except that two links of one
 * property never overlap: a link overlaps a declaration of the same property
 * (§4.2).
 */
function overlap(later: Slots, earlier: Slots): boolean {
    for (const entry of later.written) if (hasSlot(earlier, entry)) return true
    for (const entry of later.linked)
        if (earlier.written.has(entry)) return true
    return false
}

/**
 * `inner` is covered by `outer` when, in every writing mode, every property
 * `inner` writes or links is a property of `outer`. A helper variable is not
 * a property of the CSS cascade: writing one more of them does not widen a
 * class (§4.4: `leading-8` narrows `text-sm/6`).
 */
function coveredBy(inner: Slots, outer: Slots): boolean {
    for (const entry of [...inner.written, ...inner.linked]) {
        if (isHelperVariable(entry)) continue
        if (!hasSlot(outer, entry)) return false
    }
    return true
}

// ---------------------------------------------------------------- merge ----

type Class = readonly [
    candidate: string,
    cells: readonly string[],
    flags: number,
]
type Assignment = ResidualStyleBundle

interface Survivor {
    readonly owner: number
    readonly key: string | null
    readonly origin: string | undefined
    readonly value: Class
    readonly slots: Slots
    /** Every slot later narrowing classes took from this class. */
    readonly taken: Set<string>
    alive: boolean
}

/** §4.3: `later` narrows `earlier`. */
function narrows(later: Survivor, earlier: Survivor): boolean {
    if (!coveredBy(later.slots, earlier.slots)) return false
    if (coveredBy(earlier.slots, later.slots)) return false
    // A class of another stylesheet never narrows (§4.5).
    if (later.origin !== earlier.origin) return false
    const laterImportant = (later.value[2] & IMPORTANT) !== 0
    const earlierImportant = (earlier.value[2] & IMPORTANT) !== 0
    if (laterImportant !== earlierImportant) return laterImportant
    return (
        (later.value[2] & NARROWER) !== 0 &&
        (earlier.value[2] & NARROWABLE) !== 0
    )
}

function fullyTaken(earlier: Survivor): boolean {
    if (earlier.taken.size === 0) return false
    for (const entry of [...earlier.slots.written, ...earlier.slots.linked])
        if (!earlier.taken.has(entry)) return false
    return true
}

/** §4.1, one assignment at a time, against every surviving earlier class. */
export function mergeAssignmentsReference(
    assignments: readonly Assignment[],
    onNarrow?: () => void
): Assignment[] {
    const survivors: Survivor[] = []
    assignments.forEach((assignment, owner) => {
        const [key, classes, origin] = assignment
        const fresh: Survivor[] = classes.map((value) => ({
            owner,
            key,
            origin,
            value,
            slots: slotsOf(value[1]),
            taken: new Set<string>(),
            alive: true,
        }))
        // A marker or a verbatim utility only appends.
        if (key !== null) {
            for (const earlier of survivors) {
                if (!earlier.alive || earlier.key === null) continue
                // 1. The same key: the earlier class is removed.
                if (earlier.key === key) {
                    earlier.alive = false
                    continue
                }
                // 2. A later class that overlaps it removes it unless it
                //    narrows it; a narrowing class records what it took.
                for (const later of fresh) {
                    if (!overlap(later.slots, earlier.slots)) continue
                    if (narrows(later, earlier)) {
                        onNarrow?.()
                        for (const entry of [
                            ...later.slots.written,
                            ...later.slots.linked,
                        ])
                            earlier.taken.add(entry)
                        continue
                    }
                    earlier.alive = false
                    break
                }
                // 3. Nothing is left of it.
                if (earlier.alive && fullyTaken(earlier)) earlier.alive = false
            }
        }
        survivors.push(...fresh)
    })
    const merged: Assignment[] = []
    assignments.forEach((assignment, owner) => {
        const kept = survivors
            .filter((entry) => entry.owner === owner && entry.alive)
            .map((entry) => entry.value)
        if (kept.length === 0) return
        merged.push(
            assignment[2] === undefined
                ? [assignment[0], kept]
                : [assignment[0], kept, assignment[2]]
        )
    })
    return merged
}

// ------------------------------------------------------------ call forms ----

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStyle(value: unknown): value is ResidualStyleHandle {
    return isRecord(value) && value.__txStyle === 1
}

function isVariable(value: unknown): value is VariableBinding {
    return isRecord(value) && value.__txVariable === 1
}

function flatten(
    inputs: readonly StyleInput[]
): Array<ResidualStyleHandle | VariableBinding> {
    const output: Array<ResidualStyleHandle | VariableBinding> = []
    const stack: unknown[] = inputs.toReversed()
    while (stack.length > 0) {
        const input = stack.pop()
        if (Array.isArray(input)) {
            for (let index = input.length - 1; index >= 0; index -= 1)
                stack.push(input[index])
            continue
        }
        if (isStyle(input) || isVariable(input)) output.push(input)
    }
    return output
}

export function residualVariable(
    name: `--${string}`,
    value: string | number
): VariableBinding {
    return { __txVariable: 1, name, value }
}

export function compose(...inputs: readonly StyleInput[]): ResidualStyleHandle {
    const ordered: Assignment[] = []
    for (const input of flatten(inputs))
        if (isStyle(input)) ordered.push(...input.bundles)
    return { __txStyle: 1, bundles: mergeAssignmentsReference(ordered) }
}

export function props(...inputs: readonly StyleInput[]): {
    readonly className: string
    readonly style?: Readonly<Record<`--${string}`, string | number>>
} {
    const styles: ResidualStyleHandle[] = []
    const variables = new Map<`--${string}`, string | number>()
    for (const input of flatten(inputs)) {
        if (isVariable(input)) variables.set(input.name, input.value)
        else styles.push(input)
    }

    const candidates: string[] = []
    const seen = new Set<string>()
    for (const [, classes] of compose(...styles).bundles) {
        for (const [candidate] of classes) {
            if (seen.has(candidate)) continue
            seen.add(candidate)
            candidates.push(candidate)
        }
    }

    if (variables.size === 0) return { className: candidates.join(' ') }
    const style: Record<`--${string}`, string | number> = {}
    for (const [name, value] of [...variables].sort(([left], [right]) =>
        compareUtf8Bytes(left, right)
    )) {
        style[name] = value
    }
    return { className: candidates.join(' '), style }
}

export function className(...inputs: readonly StyleInput[]): string {
    return props(...inputs).className
}
