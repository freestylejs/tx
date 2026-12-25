/**
 * The arguments of the declarations that take literals: `tx.condition(segment)`, `tx.css.variable(key, { name })`,
 * `tx.defineStyleContract(name, { keys })` and `tx.packageTokens(pkg, name)`. Each reads its literals or reports why it cannot (TX1001, TX1102, TX1202).
 */
import { separatorPositions } from '@tailwind-x/model'
import {
    child,
    children,
    flag,
    isIdentifier,
    text,
    type AstNode,
} from '../ast.ts'
import type { AnalysisDiagnostics } from './diagnostics.ts'
import type { ClassLiteral } from './module_analysis.ts'
import { rangeOf, staticString, unwrap } from './syntax.ts'

/** A CSS custom-property name part: what `--tx-<namespace>-<name>` may hold. */
const VARIABLE_NAME = /^[A-Za-z_][\w-]*$/u

export class DeclarationReader {
    readonly #diagnostics: AnalysisDiagnostics

    constructor(diagnostics: AnalysisDiagnostics) {
        this.#diagnostics = diagnostics
    }

    /**
     * The one variant segment of `tx.condition(...)`: a static, non-empty string without a top-level colon or
     * whitespace, as Tailwind's `segment()` finds it (`separatorPositions`: a colon in brackets, parentheses, braces
     * or quotes, or escaped, belongs to the segment). Whitespace is TX1107, empty/compound is TX1102, and non-static
     * is TX1001.
     */
    segment(call: AstNode): ClassLiteral | null {
        const args = children(call, 'arguments')
        const only = args.length === 1 ? unwrap(args[0]) : undefined
        const literal = only ? staticString(only) : undefined
        if (only && !literal && only.type !== 'SpreadElement') {
            this.#diagnostics.report(
                'TX1001',
                rangeOf(only),
                'tx.condition() takes one variant segment written as a string literal'
            )
            return null
        }
        const problem =
            only?.type === 'SpreadElement'
                ? 'tx.condition() takes one variant segment, not a spread'
                : literal === undefined
                  ? `tx.condition() takes exactly one variant segment, not ${args.length} arguments`
                  : literal.value.length === 0
                    ? 'tx.condition() takes a non-empty variant segment'
                    : separatorPositions(literal.value, ':').length > 0
                      ? `"${literal.value}" is several variant segments; tx.condition() takes one`
                      : null
        if (problem !== null) {
            this.#diagnostics.report('TX1102', rangeOf(call), problem, {
                suggestedResolution:
                    'Pass one segment to each tx.condition(), and nest style objects to combine conditions.',
            })
            return null
        }
        if (/\s/u.test(literal!.value)) {
            const suggested = literal!.value.trim().replace(/\s+/gu, '_')
            const message =
                suggested.length > 0
                    ? `tx.condition("${literal!.value}") contains whitespace, which splits the emitted class token; write "${suggested}" (use _ for a space)`
                    : `tx.condition("${literal!.value}") contains whitespace, which splits the emitted class token; pass a single non-empty variant segment without spaces`
            this.#diagnostics.report('TX1107', rangeOf(call), message, {
                suggestedResolution:
                    suggested.length > 0
                        ? `Use "${suggested}" instead (Tailwind encodes spaces in arbitrary variants as _).`
                        : 'Pass a single non-empty variant segment without whitespace.',
            })
            return null
        }
        return literal!
    }

    /**
     * `tx.css.variable(key, { name })`: the key and the name, each a string literal. Anything else is TX1001; an empty
     * name is TX1202 (no class can carry it).
     */
    variable(call: AstNode): {
        key: ClassLiteral | null
        name: ClassLiteral | null
    } {
        const args = children(call, 'arguments')
        const shape =
            'tx.css.variable() takes a key and { name }: tx.css.variable("width", { name: "progress" })'
        const first = args[0] ? unwrap(args[0]) : undefined
        const key = first ? staticString(first) : undefined
        const options = args[1] ? unwrap(args[1]) : undefined
        const nameNode =
            options?.type === 'ObjectExpression'
                ? optionValue(options, 'name')
                : undefined
        const name = nameNode ? staticString(nameNode) : undefined
        const extra =
            options?.type === 'ObjectExpression' &&
            children(options, 'properties').some(
                (property) =>
                    property.type === 'SpreadElement' ||
                    staticPropertyName(property) !== 'name'
            )
        if (args.length !== 2 || !key || !name || extra) {
            this.#diagnostics.report('TX1001', rangeOf(call), shape, {
                suggestedResolution:
                    'Write the key and the name as string literals, with no other option.',
            })
            return { key: key ?? null, name: null }
        }
        if (name.value.length === 0) {
            this.#diagnostics.report(
                'TX1202',
                name.range,
                'tx.css.variable() takes a non-empty name: it is the CSS variable --tx-<namespace>-<name>',
                {
                    suggestedResolution:
                        'Name the variable: { name: "progress" }.',
                }
            )
            return { key, name: null }
        }
        if (!VARIABLE_NAME.test(name.value)) {
            this.#diagnostics.report(
                'TX1001',
                name.range,
                `"${name.value}" is not a CSS variable name: use letters, digits, "-" and "_", starting with a letter`,
                {
                    suggestedResolution:
                        'Name the variable like progress or bar-width.',
                }
            )
            return { key, name: null }
        }
        return { key, name }
    }

    /**
     * `tx.defineStyleContract(name, { keys })`: the name a string literal, `keys` a non-empty array of string literals
     * and nothing else (a contract names keys). Anything else is TX1001.
     */
    contract(call: AstNode): {
        name: ClassLiteral | null
        keys: readonly ClassLiteral[] | null
    } {
        const args = children(call, 'arguments')
        const first = args[0] ? unwrap(args[0]) : undefined
        const name = first ? (staticString(first) ?? null) : null
        const config = args[1] ? unwrap(args[1]) : undefined
        const list =
            config?.type === 'ObjectExpression'
                ? optionValue(config, 'keys')
                : undefined
        const items =
            list && unwrap(list)?.type === 'ArrayExpression'
                ? children(unwrap(list)!, 'elements').map((element) => {
                      const item = unwrap(element)
                      return item ? staticString(item) : undefined
                  })
                : undefined
        const keys =
            items &&
            items.length > 0 &&
            items.every((item) => item !== undefined)
                ? (items as ClassLiteral[])
                : null
        const extra =
            config?.type === 'ObjectExpression' &&
            children(config, 'properties').some(
                (property) =>
                    property.type === 'SpreadElement' ||
                    staticPropertyName(property) !== 'keys'
            )
        if (args.length !== 2 || name === null || keys === null || extra)
            this.#diagnostics.report(
                'TX1001',
                rangeOf(call),
                'tx.defineStyleContract() takes a name and { keys }: tx.defineStyleContract("Card.xstyle", { keys: ["color", "padding"] })',
                {
                    suggestedResolution:
                        'Write the name as a string literal and keys as a non-empty array of key names, with no other option.',
                }
            )
        return { name, keys }
    }
    /**
     * `tx.packageTokens(pkg, name)`: a linked package's name and the name of one of its Token Contracts,
     * each a non-empty string literal. Anything else is TX1001.
     */
    packageTokens(call: AstNode): {
        package: ClassLiteral | null
        name: ClassLiteral | null
    } {
        const args = children(call, 'arguments')
        const [pkg, name] = args.map((arg) => {
            const value = unwrap(arg)
            const literal = value ? staticString(value) : undefined
            return literal !== undefined && literal.value.length > 0
                ? literal
                : null
        })
        if (args.length !== 2 || !pkg || !name) {
            this.#diagnostics.report(
                'TX1001',
                rangeOf(call),
                'tx.packageTokens() takes a package name and a Token Contract name: tx.packageTokens("@acme/ui", "uiTokens")',
                {
                    suggestedResolution:
                        'Write both as string literals; name a contract "<module>#<export>" when several modules export that name.',
                }
            )
            return { package: null, name: null }
        }
        return { package: pkg, name }
    }
}

/** The value of the static property `name` of an object literal. */
function optionValue(object: AstNode, name: string): AstNode | undefined {
    for (const property of children(object, 'properties'))
        if (
            property.type !== 'SpreadElement' &&
            staticPropertyName(property) === name
        )
            return child(property, 'value')
    return undefined
}

/** The static name of a plain (non-computed, non-method) object property, or `undefined`. */
function staticPropertyName(property: AstNode): string | undefined {
    if (flag(property, 'computed') || flag(property, 'method')) return undefined
    const key = child(property, 'key')
    if (isIdentifier(key)) return key.name
    return key?.type === 'Literal' ? text(key, 'value') : undefined
}
