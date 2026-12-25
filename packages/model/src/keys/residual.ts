import { CLASS_IMPORTANT, CLASS_UNCERTIFIED } from './cells.ts'
import type { ClassFact } from '../knowledge/class_facts.ts'
import { compareUtf8 } from '../text/utf8.ts'

/**
 * The residual codec (keys-and-merging §4.1, §4.2, §8; architecture §10.2): the merge
 * keys, cells and flag word a class carries in a residual bundle, keys and
 * cells path-qualified. The compiler, the linker and typegen write them only
 * through it (I6), and the runtime reads keys and cells as opaque strings, so
 * every entry writes the same string for the same cell.
 */

/**
 * The merge identity of a name at a variant path: the name at the root,
 * otherwise the path's JSON, U+001F, the name. A name never holds U+001F, so
 * the two forms never collide.
 */
export function mergeCellKey(path: readonly string[], name: string): string {
    return path.length === 0 ? name : `${JSON.stringify(path)}\u001f${name}`
}

/** A class's residual identity at a path: its merge key and its cells, in UTF-8 order. */
export interface ResidualClass {
    readonly key: string
    readonly cells: readonly string[]
}

/**
 * Path qualification of foreign targets. A target a registered variant names
 * (`&::placeholder` → `placeholder`) shares that variant's path, so
 * `color: "placeholder-gray-400"` and `$placeholder: { color }` meet; any other
 * foreign target is qualified by its selector (`space-x-4`, `divide-y`).
 */
export class ResidualCodec {
    readonly #variantFor: ReadonlyMap<string, string>

    /** `variantTargets`: selector → the registered variant that names it (the state's evidence). */
    constructor(variantTargets: ReadonlyMap<string, string>) {
        this.#variantFor = variantTargets
    }

    /** A variant with multiple subjects names the complete set, not one of its subjects. */
    #groupVariant(fact: ClassFact): string | undefined {
        if (fact.target === '' || fact.cells.length < 2) return undefined
        return this.#variantFor.get(
            fact.cells.map(({ target }) => target).join(', ')
        )
    }

    /** The path and qualifier of a name written at `target` under `path`. */
    #qualify(target: string, path: readonly string[], name: string): string {
        if (target === '') return mergeCellKey(path, name)
        const variant = this.#variantFor.get(target)
        return variant === undefined
            ? mergeCellKey(path, `@${target}|${name}`)
            : mergeCellKey([...path, variant], name)
    }

    /**
     * The merge key of an assignment of `fact`'s key at `path`. `name` is the
     * assignment's unqualified key (`assignmentKey`: the key, or
     * `utilities.<classes>`).
     */
    key(fact: ClassFact, path: readonly string[], name: string): string {
        const variant = this.#groupVariant(fact)
        return variant === undefined
            ? this.#qualify(fact.target, path, name)
            : mergeCellKey([...path, variant], name)
    }

    /** Every cell of `fact` at `path`, each target qualified. */
    cells(fact: ClassFact, path: readonly string[]): readonly string[] {
        const cells = new Set<string>()
        const variant = this.#groupVariant(fact)
        for (const { target, cells: list } of fact.cells)
            for (const cell of list)
                cells.add(
                    variant === undefined
                        ? this.#qualify(target, path, cell)
                        : mergeCellKey([...path, variant], cell)
                )
        return [...cells].sort(compareUtf8)
    }

    /**
     * The flag word of a used class: order certification and the effective priority of its emitted declarations.
     * Mixed priority or an unproved declaration scope cannot certify narrowing, even through the importance shortcut.
     */
    flags(narrowing: number, important: boolean | null): number {
        return (
            narrowing |
            (important === null
                ? CLASS_UNCERTIFIED
                : important
                  ? CLASS_IMPORTANT
                  : 0)
        )
    }

    /** The class's residual identity for an assignment named `name` at `path`. */
    residual(
        fact: ClassFact,
        path: readonly string[],
        name: string
    ): ResidualClass {
        return {
            key: this.key(fact, path, name),
            cells: this.cells(fact, path),
        }
    }
}
