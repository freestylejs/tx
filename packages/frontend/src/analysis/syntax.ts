/**
 * Syntax helpers for the analysis: one parent index per program, the transparent wrappers TX looks through, and the
 * reading of static names and strings.
 */
import { visitorKeys } from 'oxc-parser'
import {
    child,
    children,
    field,
    flag,
    isAstNode,
    isIdentifier,
    type AstNode,
} from '../ast.ts'
import type { Range } from './module_analysis.ts'

/** Where a node sits: its parent and the field of the parent that holds it. */
export interface Placement {
    readonly parent: AstNode
    readonly key: string
}

/** Every node's parent, from one walk of the program. */
export class ParentIndex {
    readonly #placements = new Map<AstNode, Placement>()
    readonly #moduleCalls: AstNode[] = []

    constructor(program: AstNode) {
        const stack: AstNode[] = [program]
        for (let parent = stack.pop(); parent; parent = stack.pop()) {
            if (isModuleCall(parent)) this.#moduleCalls.push(parent)
            const keys = visitorKeys[parent.type]
            if (keys === undefined) continue
            for (let i = 0; i < keys.length; i += 1) {
                const key = keys[i]!
                const value = field(parent, key)
                if (Array.isArray(value)) {
                    for (let j = 0; j < value.length; j += 1) {
                        const item = value[j]
                        if (!isAstNode(item)) continue
                        this.#placements.set(item, { parent, key })
                        stack.push(item)
                    }
                } else if (isAstNode(value)) {
                    this.#placements.set(value, { parent, key })
                    stack.push(value)
                }
            }
        }
    }

    placement(node: AstNode): Placement | undefined {
        return this.#placements.get(node)
    }

    /** Every `import(...)` expression and `require(...)` call, wherever it is, in source order. */
    moduleCalls(): readonly AstNode[] {
        return this.#moduleCalls.toSorted((a, b) => a.start - b.start)
    }

    parent(node: AstNode): AstNode | undefined {
        return this.#placements.get(node)?.parent
    }

    /** The first ancestor that is not a transparent wrapper (see {@link unwrap}), and the node it holds. */
    outer(node: AstNode): { node: AstNode; placement: Placement | undefined } {
        let current = node
        let placement = this.placement(current)
        while (placement && WRAPPERS.has(placement.parent.type)) {
            current = placement.parent
            placement = this.placement(current)
        }
        return { node: current, placement }
    }
}

/** `import(x)`, or a call of the free name `require`. */
function isModuleCall(node: AstNode): boolean {
    if (node.type === 'ImportExpression') return true
    if (node.type !== 'CallExpression') return false
    const callee = field(node, 'callee')
    return (
        isAstNode(callee) &&
        callee.type === 'Identifier' &&
        field(callee, 'name') === 'require'
    )
}

/** Expressions that leave a value as it is: parentheses (folded by the parser), `as`, `satisfies`, `!`, `<T>x`. */
const WRAPPERS: ReadonlySet<string> = new Set([
    'ParenthesizedExpression',
    'TSAsExpression',
    'TSSatisfiesExpression',
    'TSNonNullExpression',
    'TSTypeAssertion',
])

/** The expression inside any transparent wrappers. */
export function unwrap(node: AstNode | undefined): AstNode | undefined {
    let current = node
    while (current && WRAPPERS.has(current.type))
        current = child(current, 'expression')
    return current
}

export const rangeOf = (node: AstNode): Range => [node.start, node.end]

/** A static property name: an identifier or a string literal key, not computed. */
export function staticKey(property: AstNode): string | undefined {
    if (flag(property, 'computed')) return undefined
    const key = child(property, 'key')
    if (!key) return undefined
    if (isIdentifier(key)) return key.name
    const value = field(key, 'value')
    return key.type === 'Literal' && typeof value === 'string'
        ? value
        : undefined
}

/** A string written as a literal or a template without substitutions, with the range of its text (quotes excluded). */
export function staticString(
    node: AstNode
): { value: string; range: Range } | undefined {
    if (node.type === 'Literal') {
        const value = field(node, 'value')
        return typeof value === 'string'
            ? { value, range: [node.start + 1, node.end - 1] }
            : undefined
    }
    if (
        node.type === 'TemplateLiteral' &&
        children(node, 'expressions').length === 0
    ) {
        const quasi = children(node, 'quasis')[0]
        const cooked = quasi
            ? (field(quasi, 'value') as { cooked?: unknown } | undefined)
                  ?.cooked
            : undefined
        return typeof cooked === 'string'
            ? { value: cooked, range: [node.start + 1, node.end - 1] }
            : undefined
    }
    return undefined
}

/** `false`, `null` or an unbound `undefined`: written to contribute nothing. */
export function isEmptyLiteral(
    node: AstNode,
    isUnboundUndefined: (node: AstNode) => boolean
): boolean {
    if (node.type === 'Literal') {
        const value = field(node, 'value')
        return value === false || value === null
    }
    return (
        isIdentifier(node) &&
        node.name === 'undefined' &&
        isUnboundUndefined(node)
    )
}

/** Ranges united into sorted, disjoint ranges (a nested call lies inside the call that holds it). */
export function unite(ranges: readonly Range[]): readonly Range[] {
    const united: [number, number][] = []
    for (const [start, end] of ranges.toSorted(
        (left, right) => left[0] - right[0]
    )) {
        const last = united.at(-1)
        if (last && start <= last[1]) last[1] = Math.max(last[1], end)
        else united.push([start, end])
    }
    return united
}
