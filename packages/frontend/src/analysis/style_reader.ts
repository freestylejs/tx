/**
 * The static objects of `tx.create({ name: { … } })` and `tx.style({ … })`: style objects whose keys take an item or a
 * non-empty array of them (a class string, `tx.css.raw("…")`, a reference such as `progress.ref`,
 * `tx.member("paddingInline", ref)`), whose `$name` keys nest a style under a variant, and whose spreads (`...part`)
 * name a style written as an object for the compiler to resolve. Values are read, not
 * interpreted: the compiler validates keys, classes and references against knowledge.
 */
import { child, children, field, flag, text, type AstNode } from '../ast.ts'
import type { AnalysisDiagnostics } from './diagnostics.ts'
import type { FacadeScan } from './facade.ts'
import type { InPlaceLiterals } from './in_place_literals.ts'
import type {
    ClassesNode,
    CreateMember,
    Range,
    StyleEntry,
    StyleNode,
    ValueItem,
    ValueNode,
} from './module_analysis.ts'
import { rangeOf, staticKey, staticString, unwrap } from './syntax.ts'

/** A property of a static object with a static name, and the range of the name as written (quotes excluded). */
interface NamedProperty {
    readonly name: string
    readonly nameRange: Range
    readonly value: AstNode
    readonly range: Range
}

/** `...argument` in a style object. */
interface SpreadProperty {
    readonly spread: AstNode
    readonly range: Range
}

/** `[cond]: value` in a style object, `cond` a name or a member read. */
interface ConditionProperty {
    readonly condition: AstNode
    readonly value: AstNode
    readonly range: Range
}

/** Reads the value a spread, a condition key or a reference names (`...part`, `[cond]`, `progress.ref`). */
export interface StyleValues {
    read(node: AstNode): ValueNode
}

export class StyleReader {
    readonly #facade: FacadeScan
    readonly #diagnostics: AnalysisDiagnostics
    readonly #values: StyleValues
    readonly #consumed: Set<AstNode>
    readonly #literals: InPlaceLiterals

    /** `consumed` collects the `tx.css.raw()` and `tx.member()` calls read as items; any other one is misplaced. */
    constructor(
        facade: FacadeScan,
        diagnostics: AnalysisDiagnostics,
        values: StyleValues,
        consumed: Set<AstNode>,
        literals: InPlaceLiterals
    ) {
        this.#facade = facade
        this.#diagnostics = diagnostics
        this.#values = values
        this.#consumed = consumed
        this.#literals = literals
    }

    /** The named styles of `tx.create(...)`. */
    createMembers(call: AstNode): readonly CreateMember[] {
        const object = this.#soleObject(
            call,
            'create',
            'an object of named styles: tx.create({ name: { … } })'
        )
        if (!object) return []
        const members: CreateMember[] = []
        for (const property of this.#properties(object, false)) {
            if (!('name' in property)) continue
            const value = unwrap(property.value) ?? property.value
            if (value.type !== 'ObjectExpression') {
                this.#rejectValue(
                    value,
                    `The style ${property.name} is a style object: ${property.name}: { … }`,
                    undefined,
                    `Write ${property.name}: { … } in place; to reuse a style, spread it: ${property.name}: { ...base }.`
                )
                continue
            }
            members.push({
                name: property.name,
                nameRange: property.nameRange,
                style: this.#style(value),
            })
        }
        return members
    }

    /** The style of `tx.style(...)`. */
    style(call: AstNode): StyleNode | undefined {
        const object = this.#soleObject(
            call,
            'style',
            'one style object: tx.style({ … })'
        )
        return object ? this.#style(object) : undefined
    }

    #soleObject(
        call: AstNode,
        method: string,
        shape: string
    ): AstNode | undefined {
        const args = children(call, 'arguments')
        const spread = args.find((arg) => arg.type === 'SpreadElement')
        if (spread) {
            this.#diagnostics.report(
                'TX1002',
                rangeOf(spread),
                `tx.${method}() takes ${shape}, not a spread argument`
            )
            return undefined
        }
        const object = args.length === 1 ? unwrap(args[0]) : undefined
        if (object?.type === 'ObjectExpression') return object
        if (object)
            this.#rejectValue(
                object,
                `tx.${method}() takes ${shape}`,
                undefined,
                method === 'style'
                    ? 'Write the style object in place; to reuse a style, spread it: tx.style({ ...base, … }).'
                    : undefined
            )
        else
            this.#diagnostics.report(
                'TX1001',
                rangeOf(call),
                `tx.${method}() takes ${shape}`
            )
        return undefined
    }

    #style(object: AstNode): StyleNode {
        const entries: StyleEntry[] = []
        for (const property of this.#properties(object, true)) {
            if ('spread' in property) {
                entries.push({
                    kind: 'spread',
                    value: this.#values.read(property.spread),
                    range: property.range,
                })
                continue
            }
            if ('condition' in property) {
                // Only `[ref]: { … }` is read as a condition; any other computed key is TX1004.
                const nested = unwrap(property.value) ?? property.value
                entries.push({
                    kind: 'condition',
                    condition: this.#values.read(property.condition),
                    style: this.#style(nested),
                    range: property.range,
                })
                continue
            }
            const value = unwrap(property.value) ?? property.value
            if (property.name.startsWith('$')) {
                if (value.type !== 'ObjectExpression') {
                    this.#rejectValue(
                        value,
                        `The variant ${property.name} takes a style object: ${property.name}: { … }`
                    )
                    continue
                }
                entries.push({
                    kind: 'variant',
                    name: property.name.slice(1),
                    nameRange: [
                        property.nameRange[0] + 1,
                        property.nameRange[1],
                    ],
                    style: this.#style(value),
                    range: property.range,
                })
                continue
            }
            const classes = this.#items(property.value, property.name)
            if (classes)
                entries.push({
                    kind: 'write',
                    key: property.name,
                    keyRange: property.nameRange,
                    value: classes,
                    range: property.range,
                })
        }
        return { kind: 'style', entries, range: rangeOf(object) }
    }

    #items(initializer: AstNode, key: string): ClassesNode | undefined {
        const value = unwrap(initializer) ?? initializer
        const inPlace = this.#literals.after(initializer, ':')
        if (value.type !== 'ArrayExpression') {
            const item = this.#item(value, key, inPlace)
            return item
                ? { kind: 'classes', values: [item], range: rangeOf(value) }
                : undefined
        }
        const elements = elementsOf(value)
        if (elements.length === 0) {
            this.#diagnostics.report(
                'TX1001',
                rangeOf(value),
                `The key ${key} takes at least one class`,
                { key }
            )
            return undefined
        }
        const values: ValueItem[] = []
        let valid = true
        for (const element of elements) {
            const node = element ? (unwrap(element) ?? element) : undefined
            if (!node)
                this.#diagnostics.report(
                    'TX1001',
                    rangeOf(value),
                    `The array of ${key} has a hole`,
                    { key }
                )
            else if (node.type === 'SpreadElement')
                this.#diagnostics.report(
                    'TX1002',
                    rangeOf(node),
                    `The array of ${key} spreads a runtime value`,
                    { key }
                )
            else {
                const item = this.#item(
                    node,
                    key,
                    inPlace && this.#literals.after(element!, '[,')
                )
                if (item) {
                    values.push(item)
                    continue
                }
            }
            valid = false
        }
        return valid
            ? { kind: 'classes', values, range: rangeOf(value) }
            : undefined
    }

    /** One item of a key's value, or `undefined` (reported). */
    #item(node: AstNode, key: string, inPlace: boolean): ValueItem | undefined {
        const literal = staticString(node)
        if (literal)
            return {
                kind: 'class',
                value: literal.value,
                range: literal.range,
                literal: inPlace ? rangeOf(node) : null,
            }
        const method =
            node.type === 'CallExpression'
                ? this.#facade.methodOf(node)
                : undefined
        if (method === 'raw') return this.#raw(node, key)
        if (method === 'member') return this.#member(node, key)
        if (node.type === 'Identifier' || node.type === 'MemberExpression') {
            const ref = this.#values.read(node)
            if (ref.kind !== 'dynamic' && ref.kind !== 'empty')
                return { kind: 'ref', ref, range: rangeOf(node) }
        }
        this.#rejectValue(
            node,
            `The key ${key} takes a class string, a reference such as variable.ref, or an array of them`,
            key
        )
        return undefined
    }

    /** `tx.css.raw("candidate")`: the candidate, checked by the compiler like any class. */
    #raw(call: AstNode, key: string): ValueItem | undefined {
        this.#consumed.add(call)
        const args = children(call, 'arguments')
        const only = args.length === 1 ? unwrap(args[0]) : undefined
        const literal = only ? staticString(only) : undefined
        if (literal)
            return {
                kind: 'raw',
                value: literal.value,
                range: literal.range,
                call: rangeOf(call),
            }
        this.#diagnostics.report(
            'TX1001',
            rangeOf(call),
            'tx.css.raw() takes one class written as a string literal',
            { key, suggestedResolution: 'Write tx.css.raw("bg-[#fff]").' }
        )
        return undefined
    }

    /** `tx.member("paddingInline", ref)`: a directional property of the key, and a token or variable reference. */
    #member(call: AstNode, key: string): ValueItem | undefined {
        this.#consumed.add(call)
        const args = children(call, 'arguments')
        const first = args.length === 2 && args[0] ? unwrap(args[0]) : undefined
        const property = first ? staticString(first) : undefined
        const target =
            args.length === 2 && args[1] ? unwrap(args[1]) : undefined
        const ref =
            target?.type === 'Identifier' || target?.type === 'MemberExpression'
                ? this.#values.read(target)
                : undefined
        if (property && ref && ref.kind !== 'dynamic' && ref.kind !== 'empty')
            return { kind: 'member', property, ref, range: rangeOf(call) }
        this.#diagnostics.report(
            'TX1001',
            rangeOf(call),
            'tx.member() takes a directional property as a string literal and a token or variable reference',
            {
                key,
                suggestedResolution:
                    'Write tx.member("paddingInline", tokens.spacing.controlX) or tx.member("paddingInline", gutter.ref).',
            }
        )
        return undefined
    }

    /**
     * The properties of a static object in source order; computed names and accessors are diagnostics. A spread is
     * kept where `spreads` allows it (a style object), else it is TX1002 (the sheet of `tx.create`).
     */
    #properties(
        object: AstNode,
        spreads: boolean
    ): readonly (NamedProperty | SpreadProperty | ConditionProperty)[] {
        const properties: (
            | NamedProperty
            | SpreadProperty
            | ConditionProperty
        )[] = []
        for (const property of children(object, 'properties')) {
            if (property.type === 'SpreadElement') {
                const argument = child(property, 'argument')
                if (spreads && argument)
                    properties.push({
                        spread: argument,
                        range: rangeOf(property),
                    })
                else
                    this.#diagnostics.report(
                        'TX1002',
                        rangeOf(property),
                        'tx.create() names each style; it does not spread a value',
                        {
                            suggestedResolution:
                                'Write each style as name: { … }; spread a style inside one of them instead.',
                        }
                    )
                continue
            }
            const kind = text(property, 'kind')
            if (kind === 'get' || kind === 'set' || flag(property, 'method')) {
                this.#diagnostics.report(
                    'TX1504',
                    rangeOf(property),
                    'A style object has plain properties; a getter, setter or method is not static',
                    { suggestedResolution: 'Write key: value.' }
                )
                continue
            }
            const name = staticKey(property)
            const key = child(property, 'key')
            const value = child(property, 'value')
            const reference = key ? unwrap(key) : undefined
            if (
                spreads &&
                name === undefined &&
                value &&
                unwrap(value)?.type === 'ObjectExpression' &&
                flag(property, 'computed') &&
                (reference?.type === 'Identifier' ||
                    reference?.type === 'MemberExpression')
            ) {
                properties.push({
                    condition: reference,
                    value,
                    range: rangeOf(property),
                })
                continue
            }
            if (name === undefined || !key || !value) {
                this.#diagnostics.report(
                    'TX1004',
                    rangeOf(key ?? property),
                    spreads
                        ? 'A style object key is a static name, or a tx.condition() it is computed from'
                        : 'A style name is a static name, not computed',
                    {
                        suggestedResolution: spreads
                            ? 'Write the key as an identifier or a string literal, or [cond] with const cond = tx.condition("…").'
                            : 'Write the key as an identifier or a string literal.',
                    }
                )
                continue
            }
            const nameRange: Range =
                key.type === 'Literal'
                    ? [key.start + 1, key.end - 1]
                    : rangeOf(key)
            properties.push({
                name,
                nameRange,
                value,
                range: rangeOf(property),
            })
        }
        return properties
    }

    /** Reports a value that is not static where a static one is required; `resolution` is the fix for a name or value. */
    #rejectValue(
        node: AstNode,
        expected: string,
        key?: string,
        resolution?: string
    ): void {
        const fields = key === undefined ? {} : { key }
        if (node.type === 'CallExpression') {
            const method = this.#facade.methodOf(node)
            if (method === 'raw' || method === 'member') {
                this.#consumed.add(node)
                this.#diagnostics.report(
                    'TX1001',
                    rangeOf(node),
                    `${expected}; tx.${method === 'raw' ? 'css.raw' : 'member'}() is an item of a key's value`,
                    fields
                )
                return
            }
            // A misplaced declaration is TX1003 and a method this build does not read is TX1504: reported by the facade.
            if (
                method === 'create' ||
                method === 'style' ||
                method === 'condition' ||
                (!method && this.#facade.isTxCall(node))
            )
                return
            if (method) {
                this.#diagnostics.report(
                    'TX1001',
                    rangeOf(node),
                    `${expected}; tx.${method}() gives a runtime value`,
                    fields
                )
                return
            }
        }
        if (
            node.type === 'CallExpression' ||
            node.type === 'NewExpression' ||
            node.type === 'TaggedTemplateExpression'
        ) {
            this.#diagnostics.report(
                'TX1007',
                rangeOf(node),
                `${expected}; a function call is not evaluated at build time`,
                {
                    ...fields,
                    suggestedResolution:
                        'Write the classes as string literals.',
                }
            )
            return
        }
        if (node.type === 'TemplateLiteral') {
            this.#diagnostics.report(
                'TX1001',
                rangeOf(node),
                `${expected}; a template literal with substitutions is not static`,
                fields
            )
            return
        }
        this.#diagnostics.report(
            'TX1001',
            rangeOf(node),
            `${expected}; this value is not static`,
            resolution === undefined
                ? fields
                : { ...fields, suggestedResolution: resolution }
        )
    }
}

/** An array literal's elements, holes as `null`. */
function elementsOf(array: AstNode): readonly (AstNode | null)[] {
    const value = field(array, 'elements')
    return Array.isArray(value) ? (value as (AstNode | null)[]) : []
}
