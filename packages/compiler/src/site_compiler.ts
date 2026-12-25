import type { TxCall, ValueNode } from '@tailwind-x/frontend'
import { compareUtf8 } from '@tailwind-x/model'
import type { MergeAssignment } from '@tailwind-x/runtime/merge'
import type { AppliedClasses } from './applied_classes.ts'
import type { ModuleDiagnostics } from './diagnostics.ts'
import {
    candidatesOfMerged,
    mergeNoting,
    UNBEATEN_RESOLUTION,
    unbeatenMessage,
} from './merge_notes.ts'
import type { LinkedValue, ModuleLinker } from './module_linker.ts'
import {
    type Edit,
    type EditPart,
    handleLiteral,
    RUNTIME_LOCAL,
} from './residual.ts'
import { refusedAt } from './unknown_member.ts'
import { cssVariableName } from './variables.ts'

type UseCall = TxCall & { method: 'props' | 'className' | 'compose' }

/** An argument of a use site, resolved. */
type Operand =
    | { readonly kind: 'skip' }
    | { readonly kind: 'handle'; readonly bundles: readonly MergeAssignment[] }
    | { readonly kind: 'runtime'; readonly node: ValueNode }
    /** `variable.set(value)` in `tx.props`: the CSS variable and the value expression as written. */
    | {
          readonly kind: 'binding'
          readonly name: `--${string}`
          readonly node: ValueNode & { kind: 'set' }
      }
    | {
          readonly kind: 'when'
          readonly node: ValueNode & { kind: 'when' }
          readonly value: Operand
      }
    | {
          readonly kind: 'either'
          readonly node: ValueNode & { kind: 'either' | 'fallback' }
          readonly whenTrue: Operand
          readonly whenFalse: Operand
      }
    | {
          readonly kind: 'fallback'
          readonly node: ValueNode & { kind: 'fallback' }
          readonly value: Operand
          readonly otherwise: Operand
      }
    /** `[a, b]`: its elements in order, as the runtime flattens arrays. */
    | { readonly kind: 'list'; readonly elements: readonly Operand[] }

/**
 * A `tx.props` / `tx.className` / `tx.compose` call (architecture §12):
 * folded to a literal when every argument is static, through the runtime's
 * own functions so the fold cannot differ from the runtime; otherwise a call
 * of the runtime's merge over handle literals and the runtime parts as
 * written. A `tx.props` of static handles and variable bindings folds too:
 * its class names are a literal and its `style` holds the bound values.
 */
export class SiteCompiler {
    readonly #module: string
    readonly #linker: ModuleLinker
    readonly #namespace: string
    readonly #diagnostics: ModuleDiagnostics
    readonly #applied: AppliedClasses

    constructor(
        module: string,
        linker: ModuleLinker,
        namespace: string,
        diagnostics: ModuleDiagnostics,
        applied: AppliedClasses
    ) {
        this.#module = module
        this.#linker = linker
        this.#namespace = namespace
        this.#diagnostics = diagnostics
        this.#applied = applied
    }

    /** The edit of the call, and whether it needs the runtime. */
    compile(call: UseCall): { edit: Edit; runtime: boolean } {
        const operands = call.args.map((arg) => this.#operand(arg))
        if (operands.every(isStatic)) {
            const bundles = operands.flatMap(bundlesOf)
            const bindings = operands.flatMap(bindingsOf)
            const merged = this.#merge(call, bundles)
            const names = new Set(bindings.map((binding) => binding.name))
            if (bindings.length === 0)
                return {
                    edit: {
                        range: call.range,
                        parts: [fold(call.method, merged)],
                    },
                    runtime: false,
                }
            // Bindings belong to tx.props (elsewhere TX1001). Two bindings of one variable: the runtime keeps the last,
            // and evaluates both.
            if (call.method === 'props' && names.size === bindings.length)
                return {
                    edit: {
                        range: call.range,
                        parts: foldBindings(merged, bindings),
                    },
                    runtime: false,
                }
        }
        const table = this.#table(call, operands)
        if (table !== null) return { edit: table, runtime: false }
        const parts: EditPart[] = [`${RUNTIME_LOCAL}.${call.method}(`]
        operands.forEach((operand, index) => {
            if (index > 0) parts.push(', ')
            parts.push(...operandParts(operand))
        })
        parts.push(')')
        return { edit: { range: call.range, parts }, runtime: true }
    }

    /**
     * A conditional fold (architecture §4.6): a `tx.props` / `tx.className` whose operands are static or flat
     * conditionals over static styles (`c && x`, `c ? x : y`), at most three, is a table of the static fold of every
     * combination, indexed by the conditions' truthiness, each condition written and evaluated once, in source order.
     * A binding, a nested conditional or a fourth condition keeps the runtime call; so does `tx.compose`, whose result
     * is a handle.
     */
    #table(call: UseCall, operands: readonly Operand[]): Edit | null {
        if (call.method === 'compose') return null
        const plain = (operand: Operand): boolean =>
            isStatic(operand) && bindingsOf(operand).length === 0
        const choices: (readonly [Operand, Operand] | null)[] = []
        const tests: EditPart[] = []
        let conditions = 0
        for (const operand of operands) {
            if (plain(operand)) {
                choices.push(null)
                continue
            }
            if (operand.kind !== 'when' && operand.kind !== 'either')
                return null
            const pair =
                operand.kind === 'when'
                    ? ([operand.value, SKIP] as const)
                    : ([operand.whenTrue, operand.whenFalse] as const)
            if (!pair.every(plain) || conditions === MAX_CONDITIONS) return null
            if (conditions > 0) tests.push(' | ')
            tests.push(
                '((',
                { copy: operand.node.test },
                `) ? ${1 << conditions} : 0)`
            )
            conditions += 1
            choices.push(pair)
        }
        if (conditions === 0) return null
        const entries: string[] = []
        for (let index = 0; index < 1 << conditions; index += 1) {
            let bit = 0
            const bundles = operands.flatMap((operand, at) => {
                const pair = choices[at]
                if (!pair) return bundlesOf(operand)
                const chosen = index & (1 << bit) ? pair[0] : pair[1]
                bit += 1
                return bundlesOf(chosen)
            })
            const merged = this.#merge(call, bundles)
            entries.push(JSON.stringify(candidatesOfMerged(merged)))
        }
        const lookup: EditPart[] = [`[${entries.join(',')}][`, ...tests, ']']
        return {
            range: call.range,
            parts:
                call.method === 'className'
                    ? ['(', ...lookup, ')']
                    : ['({"className":', ...lookup, '})'],
        }
    }

    /**
     * Merges a static fold's handles once and reports TX1213 (info) for any uncertified narrowing removed whole.
     * Single-handle inputs are already merged by their builder, so they need no second pass.
     */
    #merge(
        call: UseCall,
        bundles: readonly (readonly MergeAssignment[])[]
    ): readonly MergeAssignment[] {
        if (bundles.length === 0) return []
        if (bundles.length === 1) return bundles[0]!
        const flat: MergeAssignment[] = []
        for (const list of bundles)
            for (const assignment of list) flat.push(assignment)
        const { merged, unbeaten } = mergeNoting(flat)
        for (const pair of unbeaten)
            this.#diagnostics.add('TX1213', unbeatenMessage(pair), call.range, {
                candidate: pair.later[0],
                suggestedResolution: UNBEATEN_RESOLUTION,
            })
        return merged
    }

    #operand(node: ValueNode): Operand {
        if (node.kind === 'set') return this.#binding(node)
        if (node.kind === 'list')
            return {
                kind: 'list',
                elements: node.elements.map((element) =>
                    this.#operand(element)
                ),
            }
        if (node.kind === 'when')
            return { kind: 'when', node, value: this.#operand(node.value) }
        if (node.kind === 'either')
            return {
                kind: 'either',
                node,
                whenTrue: this.#operand(node.whenTrue),
                whenFalse: this.#operand(node.whenFalse),
            }
        if (node.kind === 'fallback') {
            const value = this.#operand(node.value)
            const otherwise = this.#operand(node.otherwise)
            // Handles (even empty ones) and array literals are truthy.
            // Only with that proof is a fallback a ternary on the test.
            if (value.kind === 'handle' || value.kind === 'list')
                return {
                    kind: 'either',
                    node,
                    whenTrue: value,
                    whenFalse: otherwise,
                }
            return { kind: 'fallback', node, value, otherwise }
        }
        return this.#linked(node, this.#linker.resolve(this.#module, node))
    }

    /** `variable.set(value)`: a binding of a variable of this entry, or a runtime value when the variable is one. */
    #binding(node: ValueNode & { kind: 'set' }): Operand {
        const variable = this.#linker.resolve(this.#module, node.variable)
        switch (variable.kind) {
            case 'variable': {
                const name = cssVariableName(this.#namespace, variable.call)
                return name === null
                    ? { kind: 'skip' }
                    : { kind: 'binding', name, node }
            }
            case 'runtime':
                return { kind: 'runtime', node }
            case 'foreign':
                this.#diagnostics.add(
                    'TX1701',
                    `The variable belongs to ${variable.module}, a module of another entry: bind a variable in its own entry.`,
                    node.range
                )
                return { kind: 'skip' }
            default:
                this.#diagnostics.add(
                    'TX1006',
                    '.set(value) binds a tx.css.variable(); this value is not one.',
                    node.range
                )
                return { kind: 'skip' }
        }
    }

    #linked(node: ValueNode, value: LinkedValue): Operand {
        switch (value.kind) {
            case 'handle':
                // Folded, tabled or passed to the runtime, the handle's classes are in this module's code.
                this.#applied.note(value.bundles)
                return { kind: 'handle', bundles: value.bundles }
            case 'empty':
                return { kind: 'skip' }
            case 'runtime':
            case 'runtimeHandle':
            case 'foreign':
                return { kind: 'runtime', node }
            case 'variable':
                this.#diagnostics.add(
                    'TX1006',
                    'A variable is not a style: bind a value with variable.set(value), and read it in a style with variable.ref.',
                    node.range
                )
                return { kind: 'skip' }
            case 'container':
                this.#diagnostics.add(
                    'TX1504',
                    `This is a whole ${value.origin} result, not a style: pass one of its members.`,
                    node.range
                )
                return { kind: 'skip' }
            case 'namespace':
                this.#diagnostics.add(
                    'TX1006',
                    'A module namespace is not a style: pass one of its exports.',
                    node.range
                )
                return { kind: 'skip' }
            case 'contract':
                this.#diagnostics.add(
                    'TX1003',
                    'A Style Contract is not a style: build its value with const value = contract.style({...}) at the top level, and pass the value.',
                    node.range
                )
                return { kind: 'skip' }
            case 'recipe':
                this.#diagnostics.add(
                    'TX1006',
                    `A recipe is not a style: call it with a selection, ${value.call.declaration ?? 'recipe'}({...}).`,
                    node.range
                )
                return { kind: 'skip' }
            case 'tokens':
            case 'tokenGroup':
            case 'token':
            case 'theme':
            case 'override':
                this.#diagnostics.add(
                    'TX1006',
                    value.kind === 'theme' || value.kind === 'override'
                        ? 'A theme is not a style: apply it to an element with its .attrs().'
                        : 'A token is not a style: write it under a key, tx.style({ backgroundColor: tokens.color.brand }).',
                    node.range
                )
                return { kind: 'skip' }
            case 'invalid': {
                const { range, fields } = refusedAt(
                    this.#module,
                    value.unknown,
                    node.range
                )
                this.#diagnostics.add(
                    value.code,
                    `Not a style: ${value.reason}.`,
                    range,
                    fields
                )
                return { kind: 'skip' }
            }
        }
    }
}

/** A conditional fold's cap: three conditions, eight combinations (architecture §4.6). */
const MAX_CONDITIONS = 3

const SKIP: Operand = { kind: 'skip' }

const isStatic = (operand: Operand): boolean =>
    operand.kind === 'skip' ||
    operand.kind === 'handle' ||
    operand.kind === 'binding' ||
    (operand.kind === 'list' && operand.elements.every(isStatic))

type Binding = Operand & { kind: 'binding' }

/** The bindings of a static operand, a list's flattened in order. */
const bindingsOf = (operand: Operand): Binding[] =>
    operand.kind === 'binding'
        ? [operand]
        : operand.kind === 'list'
          ? operand.elements.flatMap(bindingsOf)
          : []

/** The bundle lists of a static operand, a list's flattened in order. */
const bundlesOf = (operand: Operand): (readonly MergeAssignment[])[] =>
    operand.kind === 'handle'
        ? [operand.bundles]
        : operand.kind === 'list'
          ? operand.elements.flatMap(bundlesOf)
          : []

/**
 * The literal of a static call: exactly what the runtime returns for the same handles. An object literal stands in
 * parentheses, so it stays an expression wherever the call stood (`() => tx.props(a)`).
 */
function fold(
    method: UseCall['method'],
    merged: readonly MergeAssignment[]
): string {
    if (method === 'className')
        return JSON.stringify(candidatesOfMerged(merged))
    if (method === 'compose') return `(${handleLiteral(merged)})`
    return `(${JSON.stringify({ className: candidatesOfMerged(merged) })})`
}

/**
 * `tx.props` of static handles and bindings of distinct variables: what the runtime's props returns, with each bound
 * value evaluated once in source order, in the runtime's `style` order (UTF-8 by name).
 */
function foldBindings(
    merged: readonly MergeAssignment[],
    bindings: readonly Binding[]
): EditPart[] {
    const sorted = [...bindings].sort((left, right) =>
        compareUtf8(left.name, right.name)
    )
    const capture = sorted.some((binding, index) => binding !== bindings[index])
    const positions = new Map(
        bindings.map((binding, index) => [binding, index])
    )
    const parts: EditPart[] = [
        ...(capture ? ['((...__txBindings)=>'] : []),
        `({"className":${JSON.stringify(candidatesOfMerged(merged))},"style":{`,
    ]
    sorted.forEach((binding, index) => {
        if (index > 0) parts.push(',')
        if (capture) {
            parts.push(
                `${JSON.stringify(binding.name)}:__txBindings[${positions.get(binding)!}]`
            )
            return
        }
        parts.push(
            `${JSON.stringify(binding.name)}:(`,
            {
                copy: binding.node.value,
            },
            ')'
        )
    })
    parts.push('}})')
    if (capture) {
        parts.push(')(')
        bindings.forEach((binding, index) => {
            if (index > 0) parts.push(',')
            parts.push('(', { copy: binding.node.value }, ')')
        })
        parts.push(')')
    }
    return parts
}

function operandParts(operand: Operand): EditPart[] {
    switch (operand.kind) {
        case 'skip':
            return ['undefined']
        case 'handle':
            return [handleLiteral(operand.bundles)]
        case 'runtime':
            return [{ copy: operand.node.range }]
        case 'binding':
            return [
                `{"__txVariable":1,"name":${JSON.stringify(operand.name)},"value":(`,
                { copy: operand.node.value },
                ')}',
            ]
        case 'when':
            return [
                '(',
                { copy: operand.node.test },
                ') && ',
                ...operandParts(operand.value),
            ]
        case 'either':
            return [
                '((',
                { copy: operand.node.test },
                ') ? ',
                ...operandParts(operand.whenTrue),
                ' : ',
                ...operandParts(operand.whenFalse),
                ')',
            ]
        case 'fallback':
            return [
                '(((',
                { copy: operand.node.test },
                ') && (',
                ...operandParts(operand.value),
                ')) || (',
                ...operandParts(operand.otherwise),
                '))',
            ]
        case 'list':
            return [
                '[',
                ...operand.elements.flatMap((element, index) => [
                    ...(index > 0 ? [', '] : []),
                    ...operandParts(element),
                ]),
                ']',
            ]
    }
}
