/**
 * A structural view of oxc's ESTree nodes for generic traversal: the binder reads fields by name and walks children by
 * oxc's own visitor keys, so a node type it does not special-case is still walked completely.
 */
import { visitorKeys } from 'oxc-parser'

export interface AstNode {
    readonly type: string
    readonly start: number
    readonly end: number
}

/** An identifier node: `Identifier` in code and types, `JSXIdentifier` in JSX names. */
export interface IdentifierNode extends AstNode {
    readonly type: 'Identifier' | 'JSXIdentifier'
    readonly name: string
}

export function isAstNode(value: unknown): value is AstNode {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as { type?: unknown }).type === 'string' &&
        typeof (value as { start?: unknown }).start === 'number'
    )
}

export function isIdentifier(value: unknown): value is IdentifierNode {
    return (
        isAstNode(value) &&
        (value.type === 'Identifier' || value.type === 'JSXIdentifier')
    )
}

/** The value of a field of a node, unknown until checked. */
export function field(node: AstNode, key: string): unknown {
    return (node as unknown as Record<string, unknown>)[key]
}

/** A child node in `key`, or `undefined` when the field is empty or not a node. */
export function child(node: AstNode, key: string): AstNode | undefined {
    const value = field(node, key)
    return isAstNode(value) ? value : undefined
}

/** The nodes of a list field, holes skipped. */
export function children(node: AstNode, key: string): readonly AstNode[] {
    const value = field(node, key)
    return Array.isArray(value) ? value.filter(isAstNode) : []
}

export function flag(node: AstNode, key: string): boolean {
    return field(node, key) === true
}

export function text(node: AstNode, key: string): string | undefined {
    const value = field(node, key)
    return typeof value === 'string' ? value : undefined
}

/** Every child node of `node`, in source order of oxc's visitor keys. */
export function forEachChild(
    node: AstNode,
    visit: (child: AstNode) => void
): void {
    const keys = visitorKeys[node.type]
    if (keys === undefined) return
    for (const key of keys) {
        const value = field(node, key)
        if (Array.isArray(value)) {
            for (const item of value) if (isAstNode(item)) visit(item)
        } else if (isAstNode(value)) {
            visit(value)
        }
    }
}
