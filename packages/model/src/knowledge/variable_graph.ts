import { canonicalProperty } from '../keys/properties.ts'
import { sortedUniqueUtf8 } from '../text/utf8.ts'
import { type Declaration, referencedVariables } from './declarations.ts'

/**
 * Helper variables (keys-and-merging §3.3, §3.4): which catalogue classes write
 * a custom property, and which properties read it, at each target. Readers
 * decide keys; writers certify defaults; whether anything reads a variable
 * decides whether writing it is a cell.
 */

/** A catalogue class's write of a custom property, with its other writes at that target. */
export interface VariableWriter {
    /** `''` for the element, else the other element's selector. */
    readonly target: string
    readonly value: string
    /** The class's unconditional declarations at that target, in CSS order. */
    readonly declarations: readonly Declaration[]
}

/** What a stylesheet says about its custom properties. */
export interface VariableFacts {
    /** Some catalogue class writes it: a Tailwind helper variable, not a theme variable. */
    isHelper(variable: string): boolean
    /** Some declaration of the catalogue reads it. */
    isRead(variable: string): boolean
    /** It is written or read at that target. */
    knows(variable: string, target: string): boolean
    /**
     * The CSS properties that read it at that target, directly or through
     * helper variables: canonical CSS-in-JS names in UTF-8 order.
     */
    readers(variable: string, target: string): readonly string[]
    /** The catalogue's unconditional writes of it at that target. */
    writers(variable: string, target: string): readonly VariableWriter[]
}

const NONE: readonly never[] = Object.freeze([])

/** The variable facts of a set of catalogue classes, built class by class. */
export class VariableGraph implements VariableFacts {
    readonly #helpers = new Set<string>()
    readonly #read = new Set<string>()
    /** variable → writers. */
    readonly #writers = new Map<string, VariableWriter[]>()
    /** target → variable → direct readers (raw property names or custom properties). */
    readonly #readers = new Map<string, Map<string, Set<string>>>()
    readonly #closed = new Map<string, readonly string[]>()

    /** Adds one class's declarations, grouped by AST entry. */
    addClass(entries: readonly (readonly Declaration[])[]): void {
        this.#closed.clear()
        for (const declarations of entries) {
            const byTarget = new Map<string, Declaration[]>()
            for (const declaration of declarations) {
                if (!declaration.unconditional) continue
                const list = byTarget.get(declaration.target)
                if (list) list.push(declaration)
                else byTarget.set(declaration.target, [declaration])
            }
            for (const [target, atTarget] of byTarget)
                for (const declaration of atTarget) {
                    if (!declaration.property.startsWith('--')) continue
                    const writer = {
                        target,
                        value: declaration.value,
                        declarations: atTarget,
                    }
                    const list = this.#writers.get(declaration.property)
                    if (list) list.push(writer)
                    else this.#writers.set(declaration.property, [writer])
                }
            for (const declaration of declarations) {
                if (declaration.property.startsWith('--'))
                    this.#helpers.add(declaration.property)
                const references = referencedVariables(declaration.value)
                if (references.length === 0) continue
                let atTarget = this.#readers.get(declaration.target)
                if (!atTarget) {
                    atTarget = new Map()
                    this.#readers.set(declaration.target, atTarget)
                }
                for (const variable of references) {
                    this.#read.add(variable)
                    const set = atTarget.get(variable)
                    if (set) set.add(declaration.property)
                    else atTarget.set(variable, new Set([declaration.property]))
                }
            }
        }
    }

    isHelper(variable: string): boolean {
        return this.#helpers.has(variable)
    }

    isRead(variable: string): boolean {
        return this.#read.has(variable)
    }

    knows(variable: string, target: string): boolean {
        return (
            this.#readers.get(target)?.has(variable) === true ||
            (this.#writers
                .get(variable)
                ?.some((writer) => writer.target === target) ??
                false)
        )
    }

    readers(variable: string, target: string): readonly string[] {
        const id = `${target}\u0000${variable}`
        const cached = this.#closed.get(id)
        if (cached) return cached
        const atTarget = this.#readers.get(target)
        const natives = new Set<string>()
        const visited = new Set([variable])
        const queue = [variable]
        while (queue.length > 0) {
            const current = queue.shift()!
            for (const reader of atTarget?.get(current) ?? NONE) {
                if (!reader.startsWith('--'))
                    natives.add(canonicalProperty(reader))
                else if (this.#helpers.has(reader) && !visited.has(reader)) {
                    visited.add(reader)
                    queue.push(reader)
                }
            }
        }
        const readers = Object.freeze(sortedUniqueUtf8(natives))
        this.#closed.set(id, readers)
        return readers
    }

    /** The properties and variables that read a variable at a target, one step, as declared. */
    directReaders(variable: string, target: string): Iterable<string> {
        return this.#readers.get(target)?.get(variable) ?? NONE
    }

    writers(variable: string, target: string): readonly VariableWriter[] {
        const list = this.#writers.get(variable)
        if (!list) return NONE
        return list.filter((writer) => writer.target === target)
    }
}

/**
 * The facts of a base stylesheet and its additions together, without copying
 * the base: a project's state is Level 1 plus Level 2 (architecture §4.3).
 */
export class LayeredVariableFacts implements VariableFacts {
    readonly #base: VariableGraph
    readonly #extra: VariableGraph
    readonly #closed = new Map<string, readonly string[]>()

    constructor(base: VariableGraph, extra: VariableGraph) {
        this.#base = base
        this.#extra = extra
    }

    isHelper(variable: string): boolean {
        return this.#base.isHelper(variable) || this.#extra.isHelper(variable)
    }

    isRead(variable: string): boolean {
        return this.#base.isRead(variable) || this.#extra.isRead(variable)
    }

    knows(variable: string, target: string): boolean {
        return (
            this.#base.knows(variable, target) ||
            this.#extra.knows(variable, target)
        )
    }

    readers(variable: string, target: string): readonly string[] {
        const id = `${target}\u0000${variable}`
        const cached = this.#closed.get(id)
        if (cached) return cached
        // A reader chain may cross the layers, so walk the union directly.
        const natives = new Set<string>()
        const visited = new Set([variable])
        const queue = [variable]
        while (queue.length > 0) {
            const current = queue.shift()!
            for (const graph of [this.#base, this.#extra])
                for (const reader of graph.directReaders(current, target)) {
                    if (!reader.startsWith('--'))
                        natives.add(canonicalProperty(reader))
                    else if (this.isHelper(reader) && !visited.has(reader)) {
                        visited.add(reader)
                        queue.push(reader)
                    }
                }
        }
        const readers = Object.freeze(sortedUniqueUtf8(natives))
        this.#closed.set(id, readers)
        return readers
    }

    writers(variable: string, target: string): readonly VariableWriter[] {
        const base = this.#base.writers(variable, target)
        const extra = this.#extra.writers(variable, target)
        return extra.length === 0
            ? base
            : base.length === 0
              ? extra
              : [...base, ...extra]
    }
}
