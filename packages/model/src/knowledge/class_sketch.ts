import { field, type Infer } from '../records/define_record.ts'
import {
    certificationKey,
    type PropertyCells,
    propertyCells,
    rankUnsafeFlag,
} from './certification.ts'
import type { ClassFact } from './class_facts.ts'

/**
 * What Level 2 reads of a Level 1 class without its fact (architecture §4.3, §7):
 * its certification key and cells, and the custom properties it writes or
 * reads (the closure of affected classes). Level 1 keeps one per class that
 * has a fact, in its store record, so a stored hit derives no fact of a class
 * the project neither changes nor affects.
 */
/** `propertyCells` of a fact, in order: base and writing-mode mask. */
export const SketchCellsSchema = field.array(
    field.tuple(field.string(), field.integer())
)

export const ClassSketchSchema = field.object({
    candidate: field.string(),
    /** `certificationKey` of its fact. */
    key: field.string(),
    /** Null when declaration scope cannot prove narrowing. */
    cells: field.nullable(SketchCellsSchema),
    /** `variables` of its fact. */
    variables: field.array(field.string()),
})
export type ClassSketch = Infer<typeof ClassSketchSchema>
type SketchCells = Infer<typeof SketchCellsSchema>

/** The two representations of certification cells, shared for the life of Level 1. */
export class SketchCellMemo {
    readonly #byTarget = new Map<
        string,
        WeakMap<readonly string[], SketchCells>
    >()
    readonly #maps = new WeakMap<SketchCells, PropertyCells>()

    #project(fact: ClassFact): SketchCells {
        const map = propertyCells(fact)
        const cells = Object.freeze([...map].map((pair) => Object.freeze(pair)))
        this.#maps.set(cells, map)
        return cells
    }

    cellsOf(fact: ClassFact): SketchCells {
        const first = fact.cells[0]
        if (fact.cells.length !== 1 || first === undefined)
            return this.#project(fact)
        let byFootprint = this.#byTarget.get(first.target)
        if (byFootprint === undefined) {
            byFootprint = new WeakMap()
            this.#byTarget.set(first.target, byFootprint)
        }
        let cells = byFootprint.get(first.cells)
        if (cells !== undefined) return cells
        cells = this.#project(fact)
        if (Object.isFrozen(first.cells)) byFootprint.set(first.cells, cells)
        return cells
    }

    /** Decoded store sketches also share their cell-table entries. */
    mapOf(sketch: ClassSketch): PropertyCells | null {
        if (sketch.cells === null) return null
        let map = this.#maps.get(sketch.cells)
        if (map === undefined) {
            map = new Map(sketch.cells)
            this.#maps.set(sketch.cells, map)
        }
        return map
    }
}

/** The sketch of a class's fact. */
export function sketchOf(fact: ClassFact, memo?: SketchCellMemo): ClassSketch {
    return {
        candidate: fact.candidate,
        key: certificationKey(fact),
        cells:
            rankUnsafeFlag(fact) === 0
                ? (memo?.cellsOf(fact) ?? [...propertyCells(fact)])
                : null,
        variables: fact.variables,
    }
}

/** A sketch's cells as certification compares them. */
export function sketchCells(sketch: ClassSketch): PropertyCells | null {
    return sketch.cells === null ? null : new Map(sketch.cells)
}
