import type { FacadeReference, Range } from '@tailwind-x/frontend'
import type { MergeAssignment } from '@tailwind-x/runtime/merge'

/**
 * Residual edits (architecture §5, §12): what a module becomes
 * in production. Each edit replaces a range TX owns with literal text and
 * slices of the original source (a runtime test kept as written).
 */

export type EditPart = string | { readonly copy: Range }

export interface Edit {
    readonly range: Range
    readonly parts: readonly EditPart[]
}

/** A possible edit, lowered only if the source containing it survives. */
export interface OwnedEdit {
    readonly range: Range
    lower(): Edit | null
}

interface EditNode {
    readonly operation: OwnedEdit
    readonly children: EditNode[]
}

/**
 * Ownership is nested, while the emitter takes disjoint edits. Lower only the
 * children of a replaced operation whose source it copies; the remaining
 * children have already been consumed. Copy parts retain their original
 * offsets for the source-map writer.
 */
export class OwnedEditTree {
    readonly #roots: EditNode[] = []

    constructor(operations: readonly OwnedEdit[]) {
        const stack: EditNode[] = []
        for (const operation of operations.toSorted(
            (left, right) =>
                left.range[0] - right.range[0] || right.range[1] - left.range[1]
        )) {
            while (
                stack.length > 0 &&
                stack.at(-1)!.operation.range[1] <= operation.range[0]
            )
                stack.pop()
            const parent = stack.at(-1)
            const node: EditNode = { operation, children: [] }
            if (parent) parent.children.push(node)
            else this.#roots.push(node)
            stack.push(node)
        }
    }

    lower(): Edit[] {
        return this.#roots.flatMap((node) => this.#lower(node))
    }

    #lower(node: EditNode): Edit[] {
        const edit = node.operation.lower()
        if (edit === null)
            return node.children.flatMap((child) => this.#lower(child))
        return [
            {
                range: edit.range,
                parts: edit.parts.flatMap((part) =>
                    typeof part === 'string'
                        ? [part]
                        : this.#copy(part.copy, node.children)
                ),
            },
        ]
    }

    #copy(range: Range, children: readonly EditNode[]): EditPart[] {
        if (children.length === 0) return [{ copy: range }]
        // Siblings are disjoint; skip those before this copied span.
        let low = 0
        let high = children.length
        while (low < high) {
            const mid = (low + high) >>> 1
            const child = children[mid]
            if (child && child.operation.range[1] <= range[0]) low = mid + 1
            else high = mid
        }
        const parts: EditPart[] = []
        let at = range[0]
        for (let i = low; i < children.length; i += 1) {
            const child = children[i]
            if (!child) break
            const [start, end] = child.operation.range
            if (start >= range[1]) break
            if (at < start) parts.push({ copy: [at, start] })
            if (start >= range[0] && end <= range[1]) {
                let cursor = start
                for (const edit of this.#lower(child)) {
                    if (cursor < edit.range[0])
                        parts.push({ copy: [cursor, edit.range[0]] })
                    parts.push(...edit.parts)
                    cursor = edit.range[1]
                }
                if (cursor < end) parts.push({ copy: [cursor, end] })
            } else {
                parts.push(
                    ...this.#copy(
                        [Math.max(at, start), Math.min(end, range[1])],
                        child.children
                    )
                )
            }
            at = Math.min(end, range[1])
        }
        if (at < range[1]) parts.push({ copy: [at, range[1]] })
        return parts
    }
}

/** Certify surviving owned references; analysis has already diagnosed the rejected ones. */
export function survivingReferences(
    references: readonly FacadeReference[],
    edits: readonly Edit[]
): Range[] {
    if (references.length === 0) return []
    const retained: Range[] = []
    let at = 0
    for (const edit of edits.toSorted((a, b) => a.range[0] - b.range[0])) {
        if (at < edit.range[0]) retained.push([at, edit.range[0]])
        for (const part of edit.parts)
            if (typeof part !== 'string') retained.push(part.copy)
        at = edit.range[1]
    }
    retained.push([at, Infinity])
    retained.sort((a, b) => a[0] - b[0])
    const surviving: Range[] = []
    let index = 0
    for (const { kind, range } of references) {
        if (kind === 'rejected') continue
        while (
            index < retained.length &&
            (retained[index]?.[1] ?? Infinity) <= range[0]
        )
            index += 1
        const next = retained[index]
        if (next && next[0] < range[1]) surviving.push(range)
    }
    return surviving
}

/** A runtime module a residual imports (I13): the merge for dynamic sites, the recipe for recipes, the theme for themes. */
export type RuntimeModule = 'merge' | 'recipe' | 'theme'

/** The runtime modules in the order their imports are written. */
export const RUNTIME_ORDER: readonly RuntimeModule[] = [
    'merge',
    'recipe',
    'theme',
]

/** Each runtime module and the namespace local it takes in a transformed module. */
export const RUNTIME_MODULES: Readonly<
    Record<RuntimeModule, { readonly local: string; readonly module: string }>
> = {
    merge: { local: '__txRuntime', module: '@tailwind-x/runtime/merge' },
    recipe: { local: '__txRecipe', module: '@tailwind-x/runtime/recipe' },
    theme: { local: '__txTheme', module: '@tailwind-x/runtime/theme' },
}

/** The local name the runtime's merge namespace takes in a transformed module. */
export const RUNTIME_LOCAL = RUNTIME_MODULES.merge.local

/** The import statements of `modules`, the merge first, one per line. */
export function runtimeImports(modules: Iterable<RuntimeModule>): string {
    const wanted = new Set(modules)
    return RUNTIME_ORDER.filter((name) => wanted.has(name))
        .map(
            (name) =>
                `import * as ${RUNTIME_MODULES[name].local} from ${JSON.stringify(RUNTIME_MODULES[name].module)};`
        )
        .join('\n')
}

/** A handle as production carries it: `{ __txStyle: 1, bundles }`, deterministic text. */
export function handleLiteral(bundles: readonly MergeAssignment[]): string {
    return JSON.stringify({ __txStyle: 1, bundles })
}

/**
 * Applies the edits of a module to its source. Edits are disjoint; the
 * runtime imports the module needs are appended (an `import` declaration may
 * stand anywhere at the top level, so directives stay first).
 */
export function applyEdits(
    source: string,
    edits: readonly Edit[],
    runtime: readonly RuntimeModule[]
): string {
    const sorted = [...edits].sort(
        (left, right) => left.range[0] - right.range[0]
    )
    let out = ''
    let at = 0
    for (const edit of sorted) {
        if (edit.range[0] < at)
            throw new Error(`overlapping residual edits at ${edit.range[0]}`)
        out += source.slice(at, edit.range[0])
        for (const part of edit.parts)
            out +=
                typeof part === 'string'
                    ? part
                    : source.slice(part.copy[0], part.copy[1])
        at = edit.range[1]
    }
    out += source.slice(at)
    if (runtime.length > 0) out += `\n${runtimeImports(runtime)}\n`
    return out
}
