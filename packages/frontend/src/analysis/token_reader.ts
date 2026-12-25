/**
 * `tx.defineTokens({ ns: tree })` (tokens-and-themes guide "Token Contracts define shape, not values"): object literals
 * down to `tx.token()` leaves, read as `TokenGroup`s from the file alone. Which namespaces the installed Tailwind
 * exposes, and how names normalize, the compiler decides. Here: the tree is one object literal (TX1001); a namespace is a
 * group (TX1251); no group is empty (TX1252); names are static (TX1004); a leaf is `tx.token()` with optional static
 * metadata (TX1001), whose `override` is only `"tailwind-default"` (TX1264).
 */
import {
    child,
    children,
    field,
    flag,
    forEachChild,
    type AstNode,
} from '../ast.ts'
import type { AnalysisDiagnostics } from './diagnostics.ts'
import type { FacadeScan } from './facade.ts'
import type {
    ClassLiteral,
    TokenGroup,
    TokenLeaf,
    TreeEntry,
} from './module_analysis.ts'
import { rangeOf, staticKey, staticString, unwrap } from './syntax.ts'

/** The metadata `tx.token()` takes (`TxTokenMetadata`). */
const TOKEN_METADATA: ReadonlySet<string> = new Set([
    'description',
    'deprecated',
    'override',
])

/** How a reader reports a diagnostic (`AnalysisDiagnostics.report`). */
export type Report = AnalysisDiagnostics['report']

/** One property of a tree object: its name as written (a number key as its decimal text) and its value. */
export interface TreeProperty {
    readonly name: ClassLiteral
    readonly value: AstNode
    readonly range: readonly [number, number]
}

/**
 * The properties of a token tree or theme values object, in source order. A spread, a computed name, an accessor or a
 * method is TX1004 at that property, and is left out.
 */
export function treeProperties(
    object: AstNode,
    owner: string,
    report: Report
): TreeProperty[] {
    const properties: TreeProperty[] = []
    for (const property of children(object, 'properties')) {
        const name =
            property.type === 'SpreadElement' ? undefined : treeName(property)
        const value = child(property, 'value')
        const plain =
            property.type !== 'SpreadElement' &&
            field(property, 'kind') === 'init' &&
            !flag(property, 'method')
        if (name === undefined || !value || !plain) {
            report(
                'TX1004',
                rangeOf(property),
                `${owner} names each entry statically: no spread, computed name, accessor or method`,
                {
                    suggestedResolution:
                        'Write each entry as name: value, with an identifier, a string or a number as its name.',
                }
            )
            continue
        }
        properties.push({ name, value, range: rangeOf(property) })
    }
    return properties
}

/** A property's static name: an identifier or a string as written, a number as its decimal text. */
function treeName(property: AstNode): ClassLiteral | undefined {
    const key = child(property, 'key')
    if (!key || flag(property, 'computed')) return undefined
    const written = staticKey(property)
    if (written !== undefined)
        return {
            value: written,
            range:
                key.type === 'Literal'
                    ? [key.start + 1, key.end - 1]
                    : rangeOf(key),
        }
    const number = field(key, 'value')
    return key.type === 'Literal' && typeof number === 'number'
        ? { value: String(number), range: rangeOf(key) }
        : undefined
}

export class TokenReader {
    readonly #facade: FacadeScan
    readonly #diagnostics: AnalysisDiagnostics
    readonly #consumed: Set<AstNode>
    /** Whether the tree being read has reported a problem. */
    #broken = false

    constructor(
        facade: FacadeScan,
        diagnostics: AnalysisDiagnostics,
        consumed: Set<AstNode>
    ) {
        this.#facade = facade
        this.#diagnostics = diagnostics
        this.#consumed = consumed
    }

    /** The namespace groups of `tx.defineTokens(...)`, or `null` when the tree reported a problem. */
    read(call: AstNode): TokenGroup | null {
        this.#broken = false
        const args = children(call, 'arguments')
        const tree = args.length === 1 ? unwrap(args[0]) : undefined
        if (tree?.type !== 'ObjectExpression') {
            this.#diagnostics.report(
                'TX1001',
                rangeOf(call),
                'tx.defineTokens() takes one token tree written as an object literal',
                {
                    suggestedResolution:
                        'Write tx.defineTokens({ color: { surface: tx.token() } }).',
                }
            )
            // Leaves inside an unreadable tree are reported with it, not again as stray.
            this.#consumeLeaves(call)
            return null
        }
        const root = this.#group(tree, [])
        return this.#broken ? null : root
    }

    #group(object: AstNode, path: readonly string[]): TokenGroup {
        const owner =
            path.length === 0
                ? 'tx.defineTokens()'
                : `The token group ${path.join('.')}`
        const properties = treeProperties(object, owner, this.#report)
        if (children(object, 'properties').length === 0)
            this.#fail(
                'TX1252',
                rangeOf(object),
                path.length === 0
                    ? 'tx.defineTokens() declares at least one namespace'
                    : `The token group ${path.join('.')} is empty: give it a tx.token() or remove it`
            )
        const entries: TreeEntry<TokenGroup | TokenLeaf>[] = []
        for (const property of properties) {
            const value = unwrap(property.value) ?? property.value
            const inner = [...path, property.name.value]
            if (value.type === 'ObjectExpression') {
                entries.push({
                    name: property.name,
                    value: this.#group(value, inner),
                    range: property.range,
                })
                continue
            }
            if (path.length === 0) {
                this.#consumeLeaves(value)
                this.#fail(
                    'TX1251',
                    rangeOf(value),
                    `The namespace ${property.name.value} is a group of tokens, not a value: write ${property.name.value}: { name: tx.token() }`
                )
                continue
            }
            const leaf = this.#leaf(value, inner)
            if (leaf)
                entries.push({
                    name: property.name,
                    value: leaf,
                    range: property.range,
                })
        }
        return { kind: 'group', entries, range: rangeOf(object) }
    }

    /** `tx.token()` or `tx.token({ description, deprecated, override })`; anything else is TX1001. */
    #leaf(node: AstNode, path: readonly string[]): TokenLeaf | undefined {
        if (
            node.type !== 'CallExpression' ||
            this.#facade.methodOf(node) !== 'token'
        ) {
            this.#consumeLeaves(node)
            this.#fail(
                'TX1001',
                rangeOf(node),
                `The token ${path.join('.')} is declared with tx.token(), not given a value: values belong to tx.createTheme()`
            )
            return undefined
        }
        this.#consumed.add(node)
        const args = children(node, 'arguments')
        if (args.length === 0)
            return { kind: 'token', override: false, range: rangeOf(node) }
        const metadata = args.length === 1 ? unwrap(args[0]) : undefined
        if (metadata?.type !== 'ObjectExpression') {
            this.#fail(
                'TX1001',
                rangeOf(node),
                'tx.token() takes no argument or one metadata object written in place: { description, deprecated, override }'
            )
            return undefined
        }
        let override = false
        for (const property of treeProperties(
            metadata,
            'tx.token() metadata',
            this.#report
        )) {
            const value = unwrap(property.value) ?? property.value
            const literal = field(value, 'value')
            const name = property.name.value
            if (!TOKEN_METADATA.has(name)) {
                this.#fail(
                    'TX1001',
                    property.name.range,
                    `tx.token() has no metadata ${name}: it takes description, deprecated and override`
                )
                continue
            }
            if (name === 'override') {
                if (staticString(value)?.value === 'tailwind-default') {
                    override = true
                    continue
                }
                this.#fail(
                    'TX1264',
                    rangeOf(value),
                    'A token overrides a Tailwind default only as override: "tailwind-default"'
                )
                continue
            }
            const valid =
                name === 'description'
                    ? staticString(value) !== undefined
                    : staticString(value) !== undefined ||
                      (value.type === 'Literal' && typeof literal === 'boolean')
            if (!valid)
                this.#fail(
                    'TX1001',
                    rangeOf(value),
                    name === 'description'
                        ? 'A token description is a string literal'
                        : 'A token is deprecated with true, false or a string literal'
                )
        }
        return { kind: 'token', override, range: rangeOf(node) }
    }

    /** Reports into the diagnostics and marks the tree broken. */
    readonly #report: Report = (...args) => {
        this.#broken = true
        this.#diagnostics.report(...args)
    }

    #fail(
        code: 'TX1001' | 'TX1251' | 'TX1252' | 'TX1264',
        range: readonly [number, number],
        message: string
    ): void {
        this.#report(code, range, message)
    }

    /** Marks every `tx.token()` call under `node` as read, so a reported tree's leaves are not reported again. */
    #consumeLeaves(node: AstNode): void {
        if (
            node.type === 'CallExpression' &&
            this.#facade.methodOf(node) === 'token'
        )
            this.#consumed.add(node)
        forEachChild(node, (item) => this.#consumeLeaves(item))
    }
}
