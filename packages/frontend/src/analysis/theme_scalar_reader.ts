/**
 * The scalar leaves of theme values (tokens-and-themes guide "Derived tokens", "Native Tailwind theme primitives",
 * "Structured values"): literals, builder token paths (`t.color.brand[500]`), native primitives
 * (`t.native.color("zinc-200")`), static references, `{ family }` and the `tx.css` helpers. Each reports its own shape
 * errors from the file alone (TX1001, TX1004, TX1007; TX1261 for `shadow` and `cubicBezier`, TX1262 for `animation`);
 * a reported scalar is `undefined`, which the theme reader makes an `invalid` leaf.
 */
import {
    child,
    children,
    field,
    flag,
    forEachChild,
    isIdentifier,
    type AstNode,
} from '../ast.ts'
import type { LexicalSymbol } from '../scope/scope.ts'
import type { ScopeTracker } from '../scope/scope_tracker.ts'
import type { AnalysisDiagnostics } from './diagnostics.ts'
import type { FacadeScan } from './facade.ts'
import type {
    ClassLiteral,
    KeyframeStep,
    Range,
    ThemeScalar,
    TxMethod,
    ValueNode,
} from './module_analysis.ts'
import { rangeOf, staticString, unwrap } from './syntax.ts'
import { treeProperties } from './token_reader.ts'
import type { ValueReader } from './value_reader.ts'

/** The `tx.css` helpers a theme value holds. */
const HELPERS: ReadonlySet<TxMethod> = new Set([
    'cssValue',
    'shadow',
    'cubicBezier',
    'animation',
])

export class ThemeScalarReader {
    readonly #tracker: ScopeTracker
    readonly #values: ValueReader
    readonly #facade: FacadeScan
    readonly #diagnostics: AnalysisDiagnostics
    readonly #consumed: Set<AstNode>
    /** The builder parameter's symbol while its values are read. */
    #builder: LexicalSymbol | undefined

    constructor(
        tracker: ScopeTracker,
        values: ValueReader,
        facade: FacadeScan,
        diagnostics: AnalysisDiagnostics,
        consumed: Set<AstNode>
    ) {
        this.#tracker = tracker
        this.#values = values
        this.#facade = facade
        this.#diagnostics = diagnostics
        this.#consumed = consumed
    }

    /** Runs `read` with `t` (the builder's parameter) read as token paths. */
    withBuilder<Value>(builder: LexicalSymbol, read: () => Value): Value {
        this.#builder = builder
        try {
            return read()
        } finally {
            this.#builder = undefined
        }
    }

    /** `{ family: ["Inter", "ui-sans-serif"] }`: an object whose one entry is `family` holding an array. */
    family(object: AstNode): ThemeScalar | undefined {
        const properties = children(object, 'properties')
        const only = properties.length === 1 ? properties[0] : undefined
        const key = only ? child(only, 'key') : undefined
        const list = only ? unwrap(child(only, 'value')) : undefined
        if (
            !only ||
            flag(only, 'computed') ||
            !(
                (isIdentifier(key) && key.name === 'family') ||
                staticString(key ?? only)?.value === 'family'
            ) ||
            list?.type !== 'ArrayExpression'
        )
            return undefined
        const fonts = this.#strings(list, 'A font family')
        return fonts
            ? { kind: 'family', fonts, range: rangeOf(object) }
            : undefined
    }

    /** A scalar leaf, or `undefined` (reported). */
    scalar(node: AstNode): ThemeScalar | undefined {
        const range = rangeOf(node)
        const literal = staticString(node)
        if (literal) return { kind: 'literal', value: literal.value, range }
        const number = signedNumber(node)
        if (number !== undefined)
            return { kind: 'literal', value: number, range }
        const method = this.#facade.methodOf(node)
        if (method !== undefined) return this.#helper(node, method)
        if (
            node.type === 'TaggedTemplateExpression' ||
            node.type === 'CallExpression'
        ) {
            const native =
                node.type === 'CallExpression' ? this.#native(node) : null
            if (native !== null) return native
            if (!this.#facade.isTxCall(node))
                this.#diagnostics.report(
                    'TX1007',
                    range,
                    'A theme value is static: a function call or a tagged template other than tx.css.cssValue cannot be evaluated at build time'
                )
            return undefined
        }
        return this.#reference(node)
    }

    /** `t.native.<namespace>("<name>")`, `null` when `call` is no native lookup, `undefined` when reported. */
    #native(call: AstNode): ThemeScalar | undefined | null {
        const callee = unwrap(child(call, 'callee'))
        const namespace = callee ? child(callee, 'property') : undefined
        const object = callee ? unwrap(child(callee, 'object')) : undefined
        const native = object ? child(object, 'property') : undefined
        if (
            callee?.type !== 'MemberExpression' ||
            object?.type !== 'MemberExpression' ||
            !this.#isBuilder(unwrap(child(object, 'object'))) ||
            flag(object, 'computed') ||
            !isIdentifier(native) ||
            native.name !== 'native'
        )
            return null
        const args = children(call, 'arguments')
        const name =
            args.length === 1
                ? staticString(unwrap(args[0]) ?? args[0]!)
                : undefined
        if (flag(callee, 'computed') || !isIdentifier(namespace)) {
            this.#diagnostics.report(
                'TX1004',
                rangeOf(callee),
                'A native primitive is named t.native.<namespace>("<name>"), with the namespace written statically'
            )
            return undefined
        }
        if (name === undefined) {
            this.#diagnostics.report(
                'TX1001',
                rangeOf(call),
                `t.native.${namespace.name}() takes the primitive's name as a string literal, such as t.native.${namespace.name}("red-500")`
            )
            return undefined
        }
        return {
            kind: 'native',
            namespace: { value: namespace.name, range: rangeOf(namespace) },
            name,
            range: rangeOf(call),
        }
    }

    /** A builder token path (`t.color.brand[500]`), or a static reference to an import or a module const. */
    #reference(node: AstNode): ThemeScalar | undefined {
        const range = rangeOf(node)
        const path = this.#tokenPath(node)
        if (path === null) return undefined
        if (path !== undefined) {
            if (path[0] === 'native') {
                this.#diagnostics.report(
                    'TX1004',
                    range,
                    'A native primitive is read with a call: t.native.<namespace>("<name>")'
                )
                return undefined
            }
            return { kind: 'token', path, range }
        }
        const ref = this.#staticRef(node)
        if (ref) return ref
        this.#diagnostics.report(
            'TX1001',
            range,
            'A theme value is static: a string, a number, [light, dark], a token reference or a tx.css helper'
        )
        return undefined
    }

    /**
     * The path of `t.a.b[500]` from the builder parameter (names as written, numbers as their decimal text);
     * `undefined` when `node` is not rooted at the builder; `null` when it is but a step is not static (TX1004).
     */
    #tokenPath(node: AstNode): readonly string[] | undefined | null {
        const path: string[] = []
        let current: AstNode | undefined = node
        while (current?.type === 'MemberExpression') {
            const property = child(current, 'property')
            const value = property ? field(property, 'value') : undefined
            const step = flag(current, 'computed')
                ? property?.type === 'Literal' &&
                  (typeof value === 'string' || typeof value === 'number')
                    ? String(value)
                    : undefined
                : isIdentifier(property)
                  ? property.name
                  : undefined
            if (step === undefined || flag(current, 'optional')) {
                if (!this.#rootedAtBuilder(current)) return undefined
                this.#diagnostics.report(
                    'TX1004',
                    rangeOf(node),
                    'A token path is written with static names: t.color.palette.brand[500]'
                )
                return null
            }
            path.unshift(step)
            current = unwrap(child(current, 'object'))
        }
        if (!this.#isBuilder(current)) return undefined
        if (path.length > 0) return path
        this.#diagnostics.report(
            'TX1004',
            rangeOf(node),
            'The builder parameter is read through a token path, such as t.color.surface'
        )
        return null
    }

    #rootedAtBuilder(node: AstNode): boolean {
        let current: AstNode | undefined = node
        while (current?.type === 'MemberExpression')
            current = unwrap(child(current, 'object'))
        return this.#isBuilder(current)
    }

    #isBuilder(node: AstNode | undefined): boolean {
        return (
            this.#builder !== undefined &&
            isIdentifier(node) &&
            this.#tracker.symbolOf(node) === this.#builder
        )
    }

    #helper(node: AstNode, method: TxMethod): ThemeScalar | undefined {
        this.#consumed.add(node)
        const range = rangeOf(node)
        const args = children(node, 'arguments')
        switch (method) {
            case 'cssValue':
                return node.type === 'TaggedTemplateExpression'
                    ? this.#cssValue(node)
                    : this.#fail(
                          'TX1001',
                          range,
                          'tx.css.cssValue is a tagged template: tx.css.cssValue`calc(${t.spacing.base} * 2)`'
                      )
            case 'shadow': {
                const list = args.length === 1 ? unwrap(args[0]) : undefined
                if (
                    list?.type !== 'ArrayExpression' ||
                    children(list, 'elements').length === 0
                )
                    return this.#fail(
                        'TX1261',
                        range,
                        'tx.css.shadow() takes one non-empty array of shadow layers'
                    )
                const layers = this.#strings(list, 'A shadow layer')
                return layers ? { kind: 'shadow', layers, range } : undefined
            }
            case 'cubicBezier': {
                const numbers = args.map((arg) =>
                    signedNumber(unwrap(arg) ?? arg)
                )
                if (
                    numbers.length !== 4 ||
                    numbers.some((value) => value === undefined)
                )
                    return this.#fail(
                        'TX1261',
                        range,
                        'tx.css.cubicBezier() takes four numbers written as literals: tx.css.cubicBezier(0.2, 0, 0, 1)'
                    )
                return { kind: 'cubicBezier', args: numbers as number[], range }
            }
            case 'animation':
                return this.#animation(node, args)
            default:
                this.#diagnostics.report(
                    'TX1001',
                    range,
                    method === 'token'
                        ? 'tx.token() declares a token in tx.defineTokens(); a theme gives it a value'
                        : `A theme value is static; tx.${method}() is not one`
                )
                return undefined
        }
    }

    /** `` tx.css.cssValue`…${ref}…` ``: the text parts, and a token reference between each two. */
    #cssValue(node: AstNode): ThemeScalar | undefined {
        const template = child(node, 'quasi')
        const quasis = template
            ? children(template, 'quasis').map((quasi) => {
                  const cooked = (
                      field(quasi, 'value') as { cooked?: unknown } | undefined
                  )?.cooked
                  return typeof cooked === 'string' ? cooked : ''
              })
            : []
        const refs: ThemeScalar[] = []
        let valid = template !== undefined
        for (const expression of template
            ? children(template, 'expressions')
            : []) {
            const inner = unwrap(expression) ?? expression
            const path = this.#tokenPath(inner)
            if (path === null) {
                valid = false
                continue
            }
            const ref =
                path !== undefined && path[0] !== 'native'
                    ? ({ kind: 'token', path, range: rangeOf(inner) } as const)
                    : path === undefined
                      ? this.#staticRef(inner)
                      : undefined
            if (ref) refs.push(ref)
            else {
                valid = false
                this.#diagnostics.report(
                    'TX1001',
                    rangeOf(inner),
                    'tx.css.cssValue interpolates token references only, such as ${t.spacing.base}; native primitives and other values are not interpolated'
                )
            }
        }
        return valid
            ? { kind: 'cssValue', quasis, refs, range: rangeOf(node) }
            : undefined
    }

    /** A static reference to an import or a module const (`tokens.color.palette[500]`), or `undefined`. */
    #staticRef(node: AstNode): ThemeScalar | undefined {
        const ref = this.#refNode(node)
        return ref ? { kind: 'ref', ref, range: rangeOf(node) } : undefined
    }

    /**
     * The value node of `a.b[500]` rooted at an import or a module const the value reader knows; a number step reads as
     * its decimal text, as a token tree's number key does.
     */
    #refNode(input: AstNode): ValueNode | undefined {
        const node = unwrap(input) ?? input
        if (node.type === 'Identifier') {
            const value = this.#values.read(node)
            return value.kind === 'local' || value.kind === 'import'
                ? value
                : undefined
        }
        if (node.type !== 'MemberExpression' || flag(node, 'optional'))
            return undefined
        const property = child(node, 'property')
        const step = property ? field(property, 'value') : undefined
        const name = flag(node, 'computed')
            ? property?.type === 'Literal' &&
              (typeof step === 'string' || typeof step === 'number')
                ? String(step)
                : undefined
            : isIdentifier(property)
              ? property.name
              : undefined
        const object = child(node, 'object')
        const inner = object ? this.#refNode(object) : undefined
        return !property || name === undefined || !inner
            ? undefined
            : {
                  kind: 'member',
                  object: inner,
                  name,
                  nameRange: rangeOf(property),
                  range: rangeOf(node),
              }
    }

    /** `tx.css.animation({ value, keyframes })` with static steps (TX1262 for another shape). */
    #animation(
        node: AstNode,
        args: readonly AstNode[]
    ): ThemeScalar | undefined {
        const range = rangeOf(node)
        const input = args.length === 1 ? unwrap(args[0]) : undefined
        if (input?.type !== 'ObjectExpression')
            return this.#fail(
                'TX1262',
                range,
                'tx.css.animation() takes one object written in place: { value, keyframes }'
            )
        const report = this.#diagnostics.report.bind(this.#diagnostics)
        let value: ClassLiteral | undefined
        // `null`: written, and reported.
        let keyframes: KeyframeStep[] | null | undefined
        let valid = true
        for (const property of treeProperties(
            input,
            'tx.css.animation()',
            report
        )) {
            const inner = unwrap(property.value) ?? property.value
            if (property.name.value === 'value') value = staticString(inner)
            else if (
                property.name.value === 'keyframes' &&
                inner.type === 'ObjectExpression'
            )
                keyframes = this.#keyframes(inner) ?? null
            else {
                valid = false
                report(
                    'TX1262',
                    property.name.range,
                    `tx.css.animation() takes value and keyframes, not ${property.name.value}`
                )
            }
        }
        if (value === undefined || !keyframes) {
            if (valid && keyframes !== null)
                report(
                    'TX1262',
                    range,
                    'tx.css.animation() takes value, a string literal, and keyframes, an object of steps'
                )
            return undefined
        }
        return valid
            ? { kind: 'animation', value, keyframes, range }
            : undefined
    }

    #keyframes(object: AstNode): KeyframeStep[] | undefined {
        const report = this.#diagnostics.report.bind(this.#diagnostics)
        const steps: KeyframeStep[] = []
        let valid = true
        for (const step of treeProperties(object, 'keyframes', report)) {
            const block = unwrap(step.value) ?? step.value
            if (block.type !== 'ObjectExpression') {
                valid = false
                report(
                    'TX1262',
                    rangeOf(block),
                    `The keyframe ${step.name.value} is an object of declarations`
                )
                continue
            }
            const declarations: {
                property: ClassLiteral
                value: ClassLiteral
            }[] = []
            for (const declaration of treeProperties(
                block,
                `The keyframe ${step.name.value}`,
                report
            )) {
                const inner = unwrap(declaration.value) ?? declaration.value
                const number = signedNumber(inner)
                const text =
                    staticString(inner) ??
                    (number === undefined
                        ? undefined
                        : { value: String(number), range: rangeOf(inner) })
                if (text)
                    declarations.push({
                        property: declaration.name,
                        value: text,
                    })
                else {
                    valid = false
                    report(
                        'TX1262',
                        rangeOf(inner),
                        `A keyframe declaration is a string or a number literal`
                    )
                }
            }
            steps.push({ selector: step.name, declarations })
        }
        return valid ? steps : undefined
    }

    /** The string literals of an array, each with its range; `undefined` when one is not a string (reported). */
    #strings(list: AstNode, what: string): ClassLiteral[] | undefined {
        const strings: ClassLiteral[] = []
        let valid = true
        for (const element of children(list, 'elements')) {
            const literal = staticString(unwrap(element) ?? element)
            if (literal) strings.push(literal)
            else {
                valid = false
                this.#diagnostics.report(
                    'TX1001',
                    rangeOf(element),
                    `${what} is a string literal`
                )
            }
        }
        return valid ? strings : undefined
    }

    #fail(
        code: 'TX1001' | 'TX1261' | 'TX1262',
        range: Range,
        message: string
    ): undefined {
        this.#diagnostics.report(code, range, message)
        return undefined
    }

    /** Marks every theme helper under `node` as read, so the helpers of a reported value are not reported again. */
    consumeHelpers(node: AstNode): void {
        const method = this.#facade.methodOf(node)
        if (method !== undefined && (HELPERS.has(method) || method === 'token'))
            this.#consumed.add(node)
        forEachChild(node, (item) => this.consumeHelpers(item))
    }
}

/** A number literal, or `-` before one, written in place. */
function signedNumber(node: AstNode): number | undefined {
    const value = field(node, 'value')
    if (node.type === 'Literal' && typeof value === 'number') return value
    if (node.type !== 'UnaryExpression' || field(node, 'operator') !== '-')
        return undefined
    const argument = unwrap(child(node, 'argument'))
    const inner = argument ? field(argument, 'value') : undefined
    return argument?.type === 'Literal' && typeof inner === 'number'
        ? -inner
        : undefined
}
