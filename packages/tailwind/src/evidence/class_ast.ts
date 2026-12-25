/**
 * One class's compiled AST flattened into evidence (`AstEntry`, `PropertyRegistration`). Pure: it reads Tailwind's AST
 * nodes, or the same node shape parsed back from CSS text (`css_tree.ts`), so AST facts and CSS facts go through one
 * function. Every node kind is mapped explicitly; an unknown kind fails the capture.
 */
import type {
    AstDeclaration,
    AstEntry,
    PropertyRegistration,
} from '@tailwind-x/model'

/** A node of Tailwind's AST, or of a tree parsed from CSS. */
export interface CssNode {
    readonly kind: string
    readonly selector?: string
    readonly name?: string
    readonly params?: string
    readonly property?: string
    readonly value?: string | null
    readonly important?: boolean
    readonly nodes?: readonly CssNode[]
}

/** Evidence Tailwind gave in a shape the host does not understand: no record is produced (architecture §9). */
export class IncompleteEvidenceError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'IncompleteEvidenceError'
    }
}

export interface FlattenedClass {
    readonly entries: AstEntry[]
    readonly properties: PropertyRegistration[]
    /** Declarations Tailwind's own output drops: `--tw-sort` hints and declarations without a value. */
    readonly dropped: number
}

/**
 * Flattens the root nodes of one class. `ownSelector` is the class's selector as Tailwind writes it (`.space-x-4`).
 *
 * Node kinds: `declaration` → a declaration (`--tw-sort` sort hints and value-less declarations are dropped, as
 * Tailwind's own output drops them); `rule` → its selector joins the path; `at-rule` → `"<name> <params>"` joins the
 * path, except `@property`, which is a registration; `at-root` → its `@property` children are registrations (any
 * other child fails); `context` → transparent (its children in place); `comment` → nothing.
 */
export function flattenClassAst(
    nodes: readonly CssNode[],
    ownSelector: string,
    className: string
): FlattenedClass {
    const walker = new AstWalker(className, ownSelector)
    const entries: AstEntry[] = []
    for (const node of nodes) {
        if (node.kind !== 'rule' && node.kind !== 'at-rule')
            throw new IncompleteEvidenceError(
                `${className}: a root node of kind ${node.kind}`
            )
        const declarations: AstDeclaration[] = []
        if (node.kind === 'rule') {
            walker.children(node, [], declarations)
            entries.push({
                top: 'rule',
                topSelector:
                    node.selector === ownSelector
                        ? null
                        : (node.selector ?? ''),
                declarations,
            })
        } else {
            walker.walk(node, [], declarations)
            entries.push({ top: 'at-rule', topSelector: null, declarations })
        }
    }
    return {
        entries,
        properties: walker.properties,
        dropped: walker.dropped,
    }
}

class AstWalker {
    readonly properties: PropertyRegistration[] = []
    dropped = 0
    readonly #seen = new Set<string>()
    readonly #className: string
    readonly #ownSelector: string

    constructor(className: string, ownSelector: string) {
        this.#className = className
        this.#ownSelector = ownSelector
    }

    children(
        node: CssNode,
        path: readonly string[],
        out: AstDeclaration[]
    ): void {
        for (const child of node.nodes ?? []) this.walk(child, path, out)
    }

    walk(node: CssNode, path: readonly string[], out: AstDeclaration[]): void {
        switch (node.kind) {
            case 'declaration':
                if (
                    node.property === '--tw-sort' ||
                    node.value === undefined ||
                    node.value === null
                ) {
                    this.dropped += 1
                    return
                }
                out.push({
                    property: node.property ?? '',
                    value: node.value,
                    important: node.important === true,
                    path,
                })
                return
            case 'rule':
                // Inside an at-rule wrapper, the class's own rule is the class, not a path step.
                this.children(
                    node,
                    path.every((step) => step.startsWith('@')) &&
                        node.selector === this.#ownSelector
                        ? path
                        : [...path, node.selector ?? ''],
                    out
                )
                return
            case 'at-rule':
                if (node.name === '@property') {
                    this.#register(node)
                    return
                }
                this.children(
                    node,
                    [
                        ...path,
                        node.params
                            ? `${node.name} ${node.params}`
                            : (node.name ?? ''),
                    ],
                    out
                )
                return
            case 'at-root':
                for (const child of node.nodes ?? []) {
                    if (child.kind !== 'at-rule' || child.name !== '@property')
                        throw new IncompleteEvidenceError(
                            `${this.#className}: an at-root ${child.kind} ${child.name ?? child.selector ?? ''}`
                        )
                    this.#register(child)
                }
                return
            case 'context':
                this.children(node, path, out)
                return
            case 'comment':
                return
            default:
                throw new IncompleteEvidenceError(
                    `${this.#className}: an AST node of kind ${node.kind}`
                )
        }
    }

    #register(node: CssNode): void {
        const name = node.params ?? ''
        if (this.#seen.has(name)) return
        this.#seen.add(name)
        const descriptor = (property: string): string | null =>
            (node.nodes ?? []).find(
                (child) =>
                    child.kind === 'declaration' && child.property === property
            )?.value ?? null
        this.properties.push({
            name,
            syntax: descriptor('syntax'),
            inherits: descriptor('inherits'),
            initialValue: descriptor('initial-value'),
        })
    }
}

/** A nested selector resolved into its parent's: `&` stands for the parent; without `&` it is a descendant. */
export function nestSelector(parent: string, child: string): string {
    const outer = splitTopLevel(parent).length > 1 ? `:is(${parent})` : parent
    return splitTopLevel(child)
        .map((part) =>
            part.includes('&')
                ? part.replaceAll('&', outer)
                : `${outer} ${part}`
        )
        .join(', ')
}

/** Splits a selector list at its top-level commas. */
export function splitTopLevel(selector: string): string[] {
    const parts: string[] = []
    let depth = 0
    let start = 0
    let quote: string | null = null
    for (let index = 0; index < selector.length; index += 1) {
        const character = selector[index]
        if (quote !== null) {
            if (character === '\\') index += 1
            else if (character === quote) quote = null
            continue
        }
        if (character === '"' || character === "'") quote = character
        else if (character === '\\') index += 1
        else if (character === '(' || character === '[') depth += 1
        else if (character === ')' || character === ']') depth -= 1
        else if (character === ',' && depth === 0) {
            parts.push(selector.slice(start, index).trim())
            start = index + 1
        }
    }
    parts.push(selector.slice(start).trim())
    return parts
}

/** `CSS.escape` (CSSOM §2.1), as Tailwind escapes class names in selectors. */
export function cssEscape(value: string): string {
    const length = value.length
    if (length === 0) return ''
    let start = 0
    const first = value.charCodeAt(0)
    if (
        !(
            (first >= 0x30 && first <= 0x39) ||
            (first === 0x2d &&
                (length === 1 ||
                    (value.charCodeAt(1) >= 0x30 &&
                        value.charCodeAt(1) <= 0x39)))
        )
    ) {
        while (start < length) {
            const code = value.charCodeAt(start)
            if (
                code >= 0x80 ||
                code === 0x2d ||
                code === 0x5f ||
                (code >= 0x30 && code <= 0x39) ||
                (code >= 0x41 && code <= 0x5a) ||
                (code >= 0x61 && code <= 0x7a)
            )
                start += 1
            else break
        }
        if (start === length) return value
    }
    let result = start === 0 ? '' : value.slice(0, start)
    for (let index = start; index < length; index += 1) {
        const code = value.charCodeAt(index)
        const character = value.charAt(index)
        if (code === 0) result += '�'
        else if (
            (code >= 0x01 && code <= 0x1f) ||
            code === 0x7f ||
            (index === 0 && code >= 0x30 && code <= 0x39) ||
            (index === 1 &&
                code >= 0x30 &&
                code <= 0x39 &&
                value.charCodeAt(0) === 0x2d)
        )
            result += `\\${code.toString(16)} `
        else if (index === 0 && value.length === 1 && code === 0x2d)
            result += `\\${character}`
        else if (
            code >= 0x80 ||
            code === 0x2d ||
            code === 0x5f ||
            (code >= 0x30 && code <= 0x39) ||
            (code >= 0x41 && code <= 0x5a) ||
            (code >= 0x61 && code <= 0x7a)
        )
            result += character
        else result += `\\${character}`
    }
    return result
}

/** The selector Tailwind gives a class: `.` and its escaped name. */
export function classSelector(name: string): string {
    return `.${cssEscape(name)}`
}
