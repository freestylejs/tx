/**
 * `tx.createTheme(contract, values, options?)` and `tx.createThemeOverride(family, values)` (tokens-and-themes guide
 * "Complete Theme Families", "Derived tokens", "Native Tailwind theme primitives", "Structured values") read as
 * `ThemeValues` from the file alone. `values` is an object literal, the object a builder `(t) => ({ … })` returns, or a
 * module-scope `const` object literal of this file. What a leaf means for its namespace, whether the contract has it,
 * and every value check, the compiler decides. Here: a leaf's shape (a `[light, dark]` pair has two elements, TX1255),
 * static values and options (TX1001), static names (TX1004, and `t.native.<ns>("<name>")` only), the builder's form
 * (TX1007), the arguments (TX1252), and each helper's own shape (`tx.css.shadow`, `tx.css.cubicBezier`: TX1261;
 * `tx.css.animation`: TX1262). A reported leaf becomes `invalid`.
 */
import {
    child,
    children,
    field,
    flag,
    isIdentifier,
    type AstNode,
} from '../ast.ts'
import type { ScopeTracker } from '../scope/scope_tracker.ts'
import type { AnalysisDiagnostics } from './diagnostics.ts'
import type { FacadeScan } from './facade.ts'
import type {
    ClassLiteral,
    ThemeScalar,
    ThemeValue,
    ThemeValues,
    ValueNode,
} from './module_analysis.ts'
import { rangeOf, staticString, unwrap, type ParentIndex } from './syntax.ts'
import { ThemeScalarReader } from './theme_scalar_reader.ts'
import { treeProperties } from './token_reader.ts'
import type { ValueReader } from './value_reader.ts'

const MODES: ReadonlySet<string> = new Set(['light', 'dark', 'system'])

/** The values argument as read: its values, and the builder parameter's name when it is a builder. */
interface ReadValues {
    readonly values: ThemeValues | null
    readonly builder: string | null
}

export class ThemeReader {
    readonly #tracker: ScopeTracker
    readonly #parents: ParentIndex
    readonly #values: ValueReader
    readonly #diagnostics: AnalysisDiagnostics
    readonly #scalars: ThemeScalarReader

    constructor(
        tracker: ScopeTracker,
        parents: ParentIndex,
        values: ValueReader,
        facade: FacadeScan,
        diagnostics: AnalysisDiagnostics,
        consumed: Set<AstNode>
    ) {
        this.#tracker = tracker
        this.#parents = parents
        this.#values = values
        this.#diagnostics = diagnostics
        this.#scalars = new ThemeScalarReader(
            tracker,
            values,
            facade,
            diagnostics,
            consumed
        )
    }

    createTheme(call: AstNode): {
        contract: ValueNode
        values: ThemeValues | null
        builder: string | null
        defaultMode: ClassLiteral | null
        root: boolean | null
    } {
        const args = children(call, 'arguments')
        const contract = this.#target(args[0], call)
        if (args.length < 2 || args.length > 3) {
            this.#scalars.consumeHelpers(call)
            this.#diagnostics.report(
                'TX1252',
                rangeOf(call),
                'tx.createTheme() takes the Token Contract, its values and optional { defaultMode, root }',
                {
                    suggestedResolution:
                        'Write tx.createTheme(tokens, { color: { surface: "#fff" } }).',
                }
            )
            return {
                contract,
                values: null,
                builder: null,
                defaultMode: null,
                root: null,
            }
        }
        return {
            contract,
            ...this.#valuesArgument(args[1]!, 'tx.createTheme()', true),
            ...this.#options(args[2]),
        }
    }

    createThemeOverride(call: AstNode): {
        family: ValueNode
        values: ThemeValues | null
    } {
        const args = children(call, 'arguments')
        const family = this.#target(args[0], call)
        if (args.length !== 2) {
            this.#scalars.consumeHelpers(call)
            this.#diagnostics.report(
                'TX1252',
                rangeOf(call),
                'tx.createThemeOverride() takes the Theme Family and the tokens that change',
                {
                    suggestedResolution:
                        'Write tx.createThemeOverride(appTheme, { color: { accent: "#e11d48" } }).',
                }
            )
            return { family, values: null }
        }
        const { values } = this.#valuesArgument(
            args[1]!,
            'tx.createThemeOverride()',
            false
        )
        if (values !== null && values.entries.length === 0)
            this.#diagnostics.report(
                'TX1252',
                values.range,
                'tx.createThemeOverride() lists at least one token that changes'
            )
        return { family, values }
    }

    /** The contract or family argument, as the compiler links it. */
    #target(node: AstNode | undefined, call: AstNode): ValueNode {
        return node === undefined || node.type === 'SpreadElement'
            ? { kind: 'dynamic', range: rangeOf(node ?? call) }
            : this.#values.read(node)
    }

    #valuesArgument(
        input: AstNode,
        owner: string,
        builder: boolean
    ): ReadValues {
        const node = unwrap(input) ?? input
        if (node.type === 'ObjectExpression')
            return { values: this.#object(node), builder: null }
        if (
            node.type === 'ArrowFunctionExpression' ||
            node.type === 'FunctionExpression'
        ) {
            if (builder) return this.#builderValues(node)
            this.#scalars.consumeHelpers(node)
            this.#diagnostics.report(
                'TX1007',
                rangeOf(node),
                `${owner} takes the tokens that change as an object; the builder form is tx.createTheme()'s`
            )
            return { values: null, builder: null }
        }
        const object = isIdentifier(node) ? this.#moduleObject(node) : undefined
        if (object) return { values: this.#object(object), builder: null }
        this.#diagnostics.report(
            'TX1252',
            rangeOf(node),
            `${owner} takes its values as an object literal${builder ? ', a builder (t) => ({ … })' : ''} or a const object literal of this module`
        )
        return { values: null, builder: null }
    }

    /** `(t) => ({ … })` or `(t) => { return { … } }`: one identifier parameter, synchronous, returning an object literal. */
    #builderValues(node: AstNode): ReadValues {
        const params = children(node, 'params')
        const parameter = params.length === 1 ? params[0] : undefined
        const body = child(node, 'body')
        const statements =
            body?.type === 'BlockStatement' ? children(body, 'body') : []
        const returned =
            body?.type === 'BlockStatement'
                ? statements.length === 1 &&
                  statements[0]!.type === 'ReturnStatement'
                    ? child(statements[0]!, 'argument')
                    : undefined
                : body
        const object = returned ? unwrap(returned) : undefined
        const symbol = isIdentifier(parameter)
            ? this.#tracker.symbolOf(parameter)
            : undefined
        if (
            node.type !== 'ArrowFunctionExpression' ||
            flag(node, 'async') ||
            !isIdentifier(parameter) ||
            !symbol ||
            object?.type !== 'ObjectExpression'
        ) {
            this.#scalars.consumeHelpers(node)
            this.#diagnostics.report(
                'TX1007',
                rangeOf(node),
                'A theme builder is a synchronous arrow with one parameter that returns an object literal: (t) => ({ … })'
            )
            return { values: null, builder: null }
        }
        return {
            values: this.#scalars.withBuilder(symbol, () =>
                this.#object(object)
            ),
            builder: parameter.name,
        }
    }

    /** The object literal a module-scope `const` of this file is initialized with, when `name` refers to one. */
    #moduleObject(name: AstNode): AstNode | undefined {
        if (!isIdentifier(name)) return undefined
        const symbol = this.#tracker.symbolOf(name)
        if (!symbol?.isModuleBinding) return undefined
        for (const declaration of symbol.declarations) {
            const declarator = this.#parents.placement(declaration)
            const statement =
                declarator?.key === 'id' &&
                declarator.parent.type === 'VariableDeclarator'
                    ? this.#parents.parent(declarator.parent)
                    : undefined
            const holder = statement
                ? this.#parents.parent(statement)
                : undefined
            const topLevel =
                holder?.type === 'Program' ||
                (holder?.type === 'ExportNamedDeclaration' &&
                    this.#parents.parent(holder)?.type === 'Program')
            if (
                statement?.type !== 'VariableDeclaration' ||
                field(statement, 'kind') !== 'const' ||
                !topLevel
            )
                continue
            const init = child(declarator!.parent, 'init')
            const object = init ? unwrap(init) : undefined
            if (object?.type === 'ObjectExpression') return object
        }
        return undefined
    }

    #options(input: AstNode | undefined): {
        defaultMode: ClassLiteral | null
        root: boolean | null
    } {
        let defaultMode: ClassLiteral | null = null
        let root: boolean | null = null
        if (input === undefined) return { defaultMode, root }
        const node = unwrap(input) ?? input
        if (node.type !== 'ObjectExpression') {
            this.#diagnostics.report(
                'TX1001',
                rangeOf(node),
                'The options of tx.createTheme() are an object literal: { defaultMode, root }'
            )
            return { defaultMode, root }
        }
        const report = this.#diagnostics.report.bind(this.#diagnostics)
        for (const option of treeProperties(
            node,
            'tx.createTheme() options',
            report
        )) {
            const value = unwrap(option.value) ?? option.value
            if (option.name.value === 'defaultMode') {
                const mode = staticString(value)
                if (mode === undefined)
                    this.#diagnostics.report(
                        'TX1001',
                        rangeOf(value),
                        'defaultMode is a string literal: "light", "dark" or "system"'
                    )
                else if (!MODES.has(mode.value))
                    this.#diagnostics.report(
                        'TX1261',
                        mode.range,
                        `"${mode.value}" is no mode: defaultMode is "light", "dark" or "system"`
                    )
                else defaultMode = mode
            } else if (option.name.value === 'root') {
                const flagValue = field(value, 'value')
                if (value.type === 'Literal' && typeof flagValue === 'boolean')
                    root = flagValue
                else
                    this.#diagnostics.report(
                        'TX1001',
                        rangeOf(value),
                        'root is true or false'
                    )
            } else
                this.#diagnostics.report(
                    'TX1001',
                    option.name.range,
                    `tx.createTheme() has no option ${option.name.value}: it takes defaultMode and root`
                )
        }
        return { defaultMode, root }
    }

    /** A values object or group: its entries in source order. */
    #object(object: AstNode): ThemeValues {
        const report = this.#diagnostics.report.bind(this.#diagnostics)
        return {
            kind: 'values',
            entries: treeProperties(
                object,
                'A theme values object',
                report
            ).map((property) => ({
                name: property.name,
                value: this.#value(property.value),
                range: property.range,
            })),
            range: rangeOf(object),
        }
    }

    #value(input: AstNode): ThemeValue {
        const node = unwrap(input) ?? input
        if (node.type === 'ArrayExpression') return this.#pair(node)
        if (node.type === 'ObjectExpression')
            return this.#scalars.family(node) ?? this.#object(node)
        return (
            this.#scalars.scalar(node) ?? {
                kind: 'invalid',
                range: rangeOf(node),
            }
        )
    }

    /** `[light, dark]`: exactly two scalars (TX1255 for another length). */
    #pair(array: AstNode): ThemeValue {
        const range = rangeOf(array)
        const elements = field(array, 'elements')
        const items = Array.isArray(elements) ? (elements as unknown[]) : []
        const nodes = children(array, 'elements')
        if (
            items.length !== 2 ||
            nodes.length !== 2 ||
            nodes.some((node) => node.type === 'SpreadElement')
        ) {
            this.#scalars.consumeHelpers(array)
            this.#diagnostics.report(
                'TX1255',
                range,
                `A mode pair is exactly [light, dark]; this one has ${items.length} element${items.length === 1 ? '' : 's'}`,
                {
                    suggestedResolution:
                        'Write one shared value or [light, dark]; wrap font stacks in { family: [...] } and shadow layers in tx.css.shadow([...]).',
                }
            )
            return { kind: 'invalid', range }
        }
        const [light, dark] = nodes.map((node) => this.#modeValue(node))
        return light && dark
            ? { kind: 'pair', light, dark, range }
            : { kind: 'invalid', range }
    }

    /** One side of a mode pair: a scalar, never a nested pair or group. */
    #modeValue(input: AstNode): ThemeScalar | undefined {
        const node = unwrap(input) ?? input
        if (node.type === 'ArrayExpression') {
            this.#scalars.consumeHelpers(node)
            this.#diagnostics.report(
                'TX1255',
                rangeOf(node),
                'A side of [light, dark] is one value, not another array'
            )
            return undefined
        }
        if (node.type === 'ObjectExpression') {
            const family = this.#scalars.family(node)
            if (family) return family
            this.#scalars.consumeHelpers(node)
            this.#diagnostics.report(
                'TX1001',
                rangeOf(node),
                'A side of [light, dark] is one value, not a group of tokens'
            )
            return undefined
        }
        return this.#scalars.scalar(node)
    }
}
