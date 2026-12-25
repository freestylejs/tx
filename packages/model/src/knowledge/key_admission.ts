import { cellModeMask, decodeCell } from '../keys/cells.ts'
import { TX_DIRECTION_GROUPS, propertyKeyName } from '../keys/properties.ts'
import {
    longhandFootprint,
    TX_KEY_WRITING_MODES,
} from '../keys/writing_modes.ts'
import { field, type Infer } from '../records/define_record.ts'
import { type ValueKey, ValueTable } from '../records/value_table.ts'
import { sortedUniqueUtf8 } from '../text/utf8.ts'
import type { ClassFact } from './class_facts.ts'

/**
 * Admission (keys-and-merging §6): the actual requirements of a class and
 * the coverage of a policy. Both the compiler and typegen consume these
 * requirements. A direction group covers every directional property;
 * individual properties cover their physical longhands in each mode.
 */
export type AdmissionRefusal =
    | { readonly code: 'TX1304' }
    | { readonly code: 'TX1302'; readonly target: string }
    | {
          readonly code: 'TX1301'
          readonly property: string
          readonly key: string
      }

const ModesSchema = field.tuple(field.string(), field.integer())
const CheckSchema = field.tuple(field.string(), field.array(ModesSchema))

/** A diagnostic property and the physical writes it requires in each mode. */
type AdmissionCheck = Infer<typeof CheckSchema>

/** Null target means utilities; a nonempty target means another element. */
export const AdmissionSignatureSchema = field.object({
    target: field.nullable(field.string()),
    writes: field.array(CheckSchema),
    readers: field.array(CheckSchema),
})
export type AdmissionSignature = Infer<typeof AdmissionSignatureSchema>

const KEY_MODES = new Map<string, ReadonlyMap<string, number>>()
const PROPERTY_MODES = new Map<string, ReadonlyMap<string, number>>()

function mergeModes(
    into: Map<string, number>,
    modes: Iterable<readonly [string, number]>
): void {
    for (const [longhand, mask] of modes)
        into.set(longhand, (into.get(longhand) ?? 0) | mask)
}

function propertyModes(property: string): ReadonlyMap<string, number> {
    let known = PROPERTY_MODES.get(property)
    if (!known) {
        const modes = new Map<string, number>()
        for (const [index, mode] of TX_KEY_WRITING_MODES.entries())
            for (const longhand of longhandFootprint(property, mode))
                modes.set(longhand, (modes.get(longhand) ?? 0) | (1 << index))
        known = modes
        PROPERTY_MODES.set(property, known)
    }
    return known
}

function allowedModes(key: string): ReadonlyMap<string, number> {
    let known = KEY_MODES.get(key)
    if (!known) {
        const modes = new Map<string, number>()
        for (const property of TX_DIRECTION_GROUPS[key] ?? [key])
            mergeModes(modes, propertyModes(property))
        known = modes
        KEY_MODES.set(key, known)
    }
    return known
}

/** The longhands a key allows, in any writing mode. */
export function keyLonghands(key: string): ReadonlySet<string> {
    return new Set(allowedModes(key).keys())
}

const SIGNATURES = new WeakMap<ClassFact, AdmissionSignature>()

function admissionTarget(fact: ClassFact): string | null {
    if (fact.key.kind !== 'key') return null
    if (fact.target !== '') return fact.target
    for (const entry of fact.cells)
        if (entry.target !== '' && entry.cells.length > 0) return entry.target
    return ''
}

/** The class's requirements, preserving the diagnostic order of writes and readers. */
export function admissionSignature(fact: ClassFact): AdmissionSignature {
    const known = SIGNATURES.get(fact)
    if (known) return known
    const signature = signatureOf(fact)
    SIGNATURES.set(fact, signature)
    return signature
}

function signatureOf(fact: ClassFact): AdmissionSignature {
    const target = admissionTarget(fact)
    const writes: AdmissionCheck[] = []
    const readers: AdmissionCheck[] = []
    if (target === '') {
        const cells = new Map<string, number>()
        for (const entry of fact.cells)
            for (const cell of entry.cells) {
                if (cell.startsWith('--')) continue
                const [longhand, bits] = decodeCell(cell)
                cells.set(
                    longhand,
                    (cells.get(longhand) ?? 0) | cellModeMask(bits)
                )
            }
        for (const [property, mask] of cells)
            writes.push([property, [[property, mask]]])
        const seen = new Set<string>()
        for (const declaration of fact.declarations)
            if (declaration.property.startsWith('--'))
                for (const reader of declaration.readers)
                    if (!seen.has(reader)) {
                        seen.add(reader)
                        readers.push([reader, [...propertyModes(reader)]])
                    }
    }
    return { target, writes, readers }
}

/** Only the ordered inputs of the admission relation; values and class names are irrelevant. */
function factShapeKey(fact: ClassFact, key: ValueKey): void {
    const target = admissionTarget(fact)
    key.part(target)
    if (target !== '') return
    for (const entry of fact.cells)
        for (const cell of entry.cells)
            if (!cell.startsWith('--')) key.part(cell)
    // Boolean separators cannot collide with either cell or reader names.
    key.part(false)
    for (const declaration of fact.declarations)
        if (declaration.property.startsWith('--'))
            for (const reader of declaration.readers) key.part(reader)
    key.part(false)
}

function signatureKey(signature: AdmissionSignature, key: ValueKey): void {
    key.part(signature.target)
    for (const checks of [signature.writes, signature.readers]) {
        key.part(checks.length)
        for (const [property, modes] of checks) {
            key.part(property)
            key.part(modes.length)
            for (const [longhand, mask] of modes) {
                key.part(longhand)
                key.part(mask)
            }
        }
    }
}

/** Intern the distinct requirements carried by one catalogue, in first-use order. */
export class AdmissionSignatures {
    readonly #signatures = new ValueTable(signatureKey)
    readonly #indices = new Map<AdmissionSignature, number>()
    readonly #shapes = new ValueTable(factShapeKey)
    readonly #shapeIndices: number[] = []
    readonly #rootShapes = new WeakMap<readonly string[], number>()
    readonly #targets = new Map<string | null, number>()

    get entries(): readonly AdmissionSignature[] {
        return this.#signatures.values
    }

    /** Known summaries already share signature identities; only new identities need a content lookup. */
    intern(signature: AdmissionSignature): number {
        const known = this.#indices.get(signature)
        if (known !== undefined) return known
        const index = this.#signatures.indexOf(signature)
        this.#indices.set(signature, index)
        return index
    }

    /** Derive requirements only for distinct ordered fact shapes, not each class. */
    internFact(fact: ClassFact): number {
        const target = admissionTarget(fact)
        if (target !== '') {
            let index = this.#targets.get(target)
            if (index === undefined) {
                index = this.intern({ target, writes: [], readers: [] })
                this.#targets.set(target, index)
            }
            return index
        }
        // For the common root-only class without helper readers, the frozen
        // footprint is the entire ordered input of the admission relation.
        const first = fact.cells[0]
        if (
            fact.cells.length === 1 &&
            first !== undefined &&
            first.target === '' &&
            fact.declarations.every(
                (declaration) =>
                    !declaration.property.startsWith('--') ||
                    declaration.readers.length === 0
            )
        ) {
            const known = this.#rootShapes.get(first.cells)
            if (known !== undefined) return known
            const index = this.#internShape(fact)
            if (Object.isFrozen(first.cells))
                this.#rootShapes.set(first.cells, index)
            return index
        }
        return this.#internShape(fact)
    }

    #internShape(fact: ClassFact): number {
        const shape = this.#shapes.indexOf(fact)
        const known = this.#shapeIndices[shape]
        if (known !== undefined) return known
        const index = this.intern(signatureOf(fact))
        this.#shapeIndices[shape] = index
        return index
    }
}

const EMPTY_CELLS: readonly string[] = Object.freeze([])

/** Intern physical writing-mode cells for one catalogue render, never across renders. */
export class AdmissionCells {
    readonly #modes = new Map<string, Map<number, readonly string[]>>()
    readonly #coverage = new Map<string, readonly string[]>()

    /** Every spelling of the same physical property and mode mask shares its cells within this owner. */
    #cellsOfMode(property: string, mask: number): readonly string[] {
        let byMask = this.#modes.get(property)
        if (byMask === undefined)
            this.#modes.set(property, (byMask = new Map()))
        let known = byMask.get(mask)
        if (known === undefined) {
            const cells: string[] = []
            for (let index = 0; index < TX_KEY_WRITING_MODES.length; index++)
                if ((mask & (1 << index)) !== 0)
                    cells.push(`${property}@${index}`)
            known = Object.freeze(cells)
            byMask.set(mask, known)
        }
        return known
    }

    #atomicCells(
        modes: Iterable<readonly [string, number]>
    ): readonly string[] {
        let first: readonly string[] | undefined
        let union: Set<string> | undefined
        for (const [property, mask] of modes) {
            const cells = this.#cellsOfMode(property, mask)
            if (first === undefined) first = cells
            else if (first !== cells) {
                union ??= new Set(first)
                for (const cell of cells) union.add(cell)
            }
        }
        return union === undefined
            ? (first ?? EMPTY_CELLS)
            : sortedUniqueUtf8(union)
    }

    /** A key's coverage as a union of physical writing-mode cells. */
    coverage(key: string): readonly string[] {
        let cells = this.#coverage.get(key)
        if (cells === undefined) {
            cells = Object.freeze(this.#atomicCells(allowedModes(key)))
            this.#coverage.set(key, cells)
        }
        return cells
    }

    /** The cells a policy must cover to admit a signature, or null if no policy may admit it. */
    required(signature: AdmissionSignature): readonly string[] | null {
        if (signature.target !== '') return null
        const checks =
            signature.readers.length === 0
                ? signature.writes
                : signature.writes.length === 0
                  ? signature.readers
                  : [...signature.writes, ...signature.readers]
        const first = checks[0]
        return checks.length === 1 && first !== undefined
            ? this.#atomicCells(first[1])
            : this.#atomicCells(checks.flatMap(([, modes]) => modes))
    }
}

/** A set of allowed keys. */
export class KeyAdmission {
    readonly keys: readonly string[]
    readonly #allowed = new Map<string, number>()

    constructor(keys: Iterable<string>) {
        this.keys = [...keys]
        for (const key of this.keys)
            mergeModes(this.#allowed, allowedModes(key))
    }

    /** Whether the keys allow a CSS property, in every writing mode. */
    allows(property: string): boolean {
        return this.#covers(propertyModes(property))
    }

    #covers(modes: Iterable<readonly [string, number]>): boolean {
        for (const [longhand, mask] of modes)
            if (((this.#allowed.get(longhand) ?? 0) & mask) !== mask)
                return false
        return true
    }

    refusal(fact: ClassFact): AdmissionRefusal | null {
        return this.refusalOf(admissionSignature(fact))
    }

    refusalOf(signature: AdmissionSignature): AdmissionRefusal | null {
        if (signature.target === null) return { code: 'TX1304' }
        if (signature.target !== '')
            return { code: 'TX1302', target: signature.target }
        for (const [property, modes] of signature.writes)
            if (!this.#covers(modes)) return outside(property)
        for (const [property, modes] of signature.readers)
            if (!this.#covers(modes)) return outside(property)
        return null
    }
}

const outside = (property: string): AdmissionRefusal => ({
    code: 'TX1301',
    property,
    key: propertyKeyName(property),
})
