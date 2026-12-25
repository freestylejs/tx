/**
 * Values at use sites and in module-scope `const`s (`ValueNode`). A value is a static reference — a `tx.*` call, a
 * module `const`, an import, a member of one of these — or a runtime choice between them (`c && a`, `c ? a : b`,
 * `c ? a : null`, `(c && a) || b`). Anything else is `dynamic`: the compiler decides whether it is allowed there.
 * Reading never reports; the call reader judges the values it receives.
 */
import {
    child,
    children,
    field,
    flag,
    isAstNode,
    isIdentifier,
    text,
    type AstNode,
} from '../ast.ts'
import type { ScopeTracker } from '../scope/scope_tracker.ts'
import type { FacadeScan } from './facade.ts'
import type {
    BindingRecord,
    Range,
    RecipeSelection,
    ValueNode,
} from './module_analysis.ts'
import type { ModuleRecords } from './module_records.ts'
import {
    isEmptyLiteral,
    rangeOf,
    staticKey,
    unwrap,
    type ParentIndex,
} from './syntax.ts'

/** A module-scope `const name = init`. */
interface Declarator {
    readonly name: string
    readonly init: AstNode
    readonly range: Range
}

const PENDING = Symbol('pending')

export class ValueReader {
    readonly #tracker: ScopeTracker
    readonly #records: ModuleRecords
    readonly #facade: FacadeScan
    readonly #callIds: ReadonlyMap<AstNode, number>
    readonly #parents: ParentIndex
    readonly #localValues = new Map<AstNode, ValueNode | typeof PENDING>()
    /** By the declaring identifier node. */
    readonly #declarators = new Map<AstNode, Declarator>()
    readonly #byName = new Map<string, Declarator>()
    readonly #values = new Map<Declarator, ValueNode | typeof PENDING>()

    constructor(
        program: AstNode,
        tracker: ScopeTracker,
        records: ModuleRecords,
        facade: FacadeScan,
        callIds: ReadonlyMap<AstNode, number>,
        parents: ParentIndex
    ) {
        this.#tracker = tracker
        this.#records = records
        this.#facade = facade
        this.#callIds = callIds
        this.#parents = parents
        for (const declaration of moduleConsts(program)) {
            for (const declarator of children(declaration, 'declarations')) {
                const id = child(declarator, 'id')
                const init = child(declarator, 'init')
                if (!isIdentifier(id) || !init) continue
                const entry: Declarator = {
                    name: tracker.bindingName(id),
                    init,
                    range: rangeOf(declarator),
                }
                this.#declarators.set(id, entry)
                this.#byName.set(entry.name, entry)
            }
        }
    }

    /** Every module-scope `const` whose value is not `dynamic`, in source order. */
    bindings(): readonly BindingRecord[] {
        const records: BindingRecord[] = []
        for (const declarator of this.#declarators.values()) {
            const value = this.#valueOf(declarator)
            if (value.kind !== 'dynamic')
                records.push({
                    name: declarator.name,
                    value,
                    range: declarator.range,
                })
        }
        return records
    }

    /** The value of the module-scope `const` named `name`, when it has one. */
    bindingValue(name: string): ValueNode | undefined {
        const declarator = this.#byName.get(name)
        const value = declarator ? this.#valueOf(declarator) : undefined
        return value?.kind === 'dynamic' ? undefined : value
    }

    read(input: AstNode): ValueNode {
        const node = unwrap(input) ?? input
        const range = rangeOf(node)
        const dynamic: ValueNode = { kind: 'dynamic', range }
        if (
            isEmptyLiteral(
                node,
                (item) => isIdentifier(item) && !this.#tracker.hasBinding(item)
            )
        )
            return { kind: 'empty', range }
        switch (node.type) {
            case 'CallExpression': {
                // A placed contract style is a call of TX's, though not of the facade.
                const placed = this.#callIds.get(node)
                if (placed !== undefined)
                    return { kind: 'call', call: placed, range }
                if (!this.#facade.methodOf(node))
                    return (
                        this.#binding(node, range) ??
                        this.#invoke(node, range) ??
                        dynamic
                    )
                const id = this.#callIds.get(node)
                return id === undefined
                    ? dynamic
                    : { kind: 'call', call: id, range }
            }
            case 'Identifier':
                return this.#identifier(node, range) ?? dynamic
            case 'MemberExpression':
                return this.#member(node, range) ?? dynamic
            case 'LogicalExpression':
                return this.#logical(node, range) ?? dynamic
            case 'ConditionalExpression': {
                const test = child(node, 'test')
                const whenTrue = this.#static(child(node, 'consequent'))
                const whenFalse = this.#static(child(node, 'alternate'))
                if (!test || !whenTrue || !whenFalse) return dynamic
                if (whenFalse.kind === 'empty')
                    return {
                        kind: 'when',
                        test: rangeOf(test),
                        value: whenTrue,
                        range,
                    }
                return {
                    kind: 'either',
                    test: rangeOf(test),
                    whenTrue,
                    whenFalse,
                    range,
                }
            }
            case 'ArrayExpression':
                return { kind: 'list', elements: this.#elements(node), range }
            default:
                return dynamic
        }
    }

    /** An array's elements; a spread or a hole is a `dynamic` element (a hole's range is empty, where it stands). */
    #elements(array: AstNode): readonly ValueNode[] {
        const items = field(array, 'elements')
        const elements: ValueNode[] = []
        let previous = array.start + 1
        for (const item of Array.isArray(items) ? (items as unknown[]) : []) {
            if (!isAstNode(item)) {
                elements.push({ kind: 'dynamic', range: [previous, previous] })
                continue
            }
            elements.push(
                item.type === 'SpreadElement'
                    ? { kind: 'dynamic', range: rangeOf(item) }
                    : this.read(item)
            )
            previous = item.end
        }
        return elements
    }

    /** A value that is not `dynamic`, or `undefined`. */
    #static(node: AstNode | undefined): ValueNode | undefined {
        if (!node) return undefined
        const value = this.read(node)
        return value.kind === 'dynamic' ? undefined : value
    }

    #identifier(node: AstNode, range: Range): ValueNode | undefined {
        if (!isIdentifier(node)) return undefined
        const symbol = this.#tracker.symbolOf(node)
        if (!symbol) return undefined
        if (!symbol.isModuleBinding) {
            const declaration = symbol.declarations[0]
            const value =
                symbol.declarations.length === 1 && declaration
                    ? this.#localValue(declaration)
                    : undefined
            return value ? { kind: 'localShape', value, range } : undefined
        }
        const imported = this.#records.importOf(symbol)
        if (imported)
            return {
                kind: 'import',
                import: imported.import,
                name: imported.name,
                range,
            }
        for (const declaration of symbol.declarations) {
            const declarator = this.#declarators.get(declaration)
            if (declarator && this.#valueOf(declarator).kind !== 'dynamic')
                return { kind: 'local', name: declarator.name, range }
        }
        return undefined
    }

    /** A local const initializer is inspected for shape only, without moving its evaluation. */
    #localValue(id: AstNode): ValueNode | undefined {
        const cached = this.#localValues.get(id)
        if (cached === PENDING) return undefined
        if (cached) return cached.kind === 'dynamic' ? undefined : cached
        const declarator = this.#parents.parent(id)
        const statement = declarator && this.#parents.parent(declarator)
        if (
            declarator?.type !== 'VariableDeclarator' ||
            child(declarator, 'id') !== id ||
            statement?.type !== 'VariableDeclaration' ||
            text(statement, 'kind') !== 'const'
        )
            return undefined
        const init = unwrap(child(declarator, 'init'))
        if (init?.type !== 'CallExpression') return undefined
        this.#localValues.set(id, PENDING)
        const value = this.read(init)
        this.#localValues.set(
            id,
            value.kind === 'invoke'
                ? value
                : { kind: 'dynamic', range: rangeOf(init) }
        )
        return value.kind === 'invoke' ? value : undefined
    }

    #member(node: AstNode, range: Range): ValueNode | undefined {
        if (flag(node, 'optional')) return undefined
        const property = child(node, 'property')
        const name = flag(node, 'computed')
            ? computedName(property)
            : isIdentifier(property)
              ? property.name
              : undefined
        const object = this.#static(child(node, 'object'))
        if (!property || name === undefined) return undefined
        if (!object || object.kind === 'empty') return undefined
        const nameRange = rangeOf(property)
        return { kind: 'member', object, name, nameRange, range }
    }

    /** `variable.set(expression)`: one argument, read from a static reference. */
    #binding(node: AstNode, range: Range): ValueNode | undefined {
        const callee = unwrap(child(node, 'callee'))
        const property = callee ? child(callee, 'property') : undefined
        const args = children(node, 'arguments')
        if (
            callee?.type !== 'MemberExpression' ||
            flag(callee, 'computed') ||
            flag(callee, 'optional') ||
            flag(node, 'optional') ||
            !isIdentifier(property) ||
            property.name !== 'set' ||
            args.length !== 1 ||
            args[0]!.type === 'SpreadElement'
        )
            return undefined
        const variable = this.#static(child(callee, 'object'))
        if (!variable || variable.kind === 'empty') return undefined
        return { kind: 'set', variable, value: rangeOf(args[0]!), range }
    }

    /** A call of a static reference; its shape is independent of whether its arguments fold. */
    #invoke(node: AstNode, range: Range): ValueNode | undefined {
        if (flag(node, 'optional')) return undefined
        const callee = this.#static(child(node, 'callee'))
        if (!callee || callee.kind === 'empty' || callee.kind === 'call')
            return undefined
        const args = children(node, 'arguments')
        if (args.some((arg) => arg.type === 'SpreadElement'))
            return { kind: 'invoke', callee, selection: null, args: [], range }
        const selection = args[0] ? (this.#selection(args[0]) ?? null) : []
        const styles = args.slice(1).map((arg) => this.read(arg))
        return { kind: 'invoke', callee, selection, args: styles, range }
    }

    /** An object literal of static names and literal values (`undefined` keeps a default: left out), or `undefined`. */
    #selection(input: AstNode): RecipeSelection[] | undefined {
        const node = unwrap(input) ?? input
        if (
            isEmptyLiteral(
                node,
                (item) => isIdentifier(item) && !this.#tracker.hasBinding(item)
            )
        )
            return []
        if (node.type !== 'ObjectExpression') return undefined
        const selection: RecipeSelection[] = []
        for (const property of children(node, 'properties')) {
            const name =
                property.type === 'SpreadElement'
                    ? undefined
                    : staticKey(property)
            const key = child(property, 'key')
            const value = unwrap(child(property, 'value'))
            if (
                name === undefined ||
                !key ||
                !value ||
                flag(property, 'shorthand')
            )
                return undefined
            if (
                isIdentifier(value) &&
                value.name === 'undefined' &&
                !this.#tracker.hasBinding(value)
            )
                continue
            const literal = field(value, 'value')
            if (
                value.type !== 'Literal' ||
                (typeof literal !== 'string' &&
                    typeof literal !== 'number' &&
                    typeof literal !== 'boolean')
            )
                return undefined
            const quoted = key.type === 'Literal'
            selection.push({
                axis: {
                    value: name,
                    range: quoted ? [key.start + 1, key.end - 1] : rangeOf(key),
                },
                value: literal,
                range: rangeOf(value),
            })
        }
        return selection
    }

    #logical(node: AstNode, range: Range): ValueNode | undefined {
        const operator = text(node, 'operator')
        const left = child(node, 'left')
        if (!left) return undefined
        if (operator === '&&') {
            const value = this.#static(child(node, 'right'))
            return value
                ? { kind: 'when', test: rangeOf(left), value, range }
                : undefined
        }
        const inner = unwrap(left)
        if (
            operator !== '||' ||
            inner?.type !== 'LogicalExpression' ||
            text(inner, 'operator') !== '&&'
        )
            return undefined
        const test = child(inner, 'left')
        const whenTrue = this.#static(child(inner, 'right'))
        const whenFalse = this.#static(child(node, 'right'))
        if (!test || !whenTrue || !whenFalse) return undefined
        return {
            kind: 'fallback',
            test: rangeOf(test),
            value: whenTrue,
            otherwise: whenFalse,
            range,
        }
    }

    #valueOf(declarator: Declarator): ValueNode {
        const known = this.#values.get(declarator)
        if (known === PENDING)
            return { kind: 'dynamic', range: rangeOf(declarator.init) }
        if (known) return known
        this.#values.set(declarator, PENDING)
        const value = this.read(declarator.init)
        this.#values.set(declarator, value)
        return value
    }
}

/** The `const` declarations of the module scope, exported or not; ambient ones declare nothing. */
function moduleConsts(program: AstNode): readonly AstNode[] {
    const found: AstNode[] = []
    for (const statement of children(program, 'body')) {
        const declaration =
            statement.type === 'ExportNamedDeclaration'
                ? child(statement, 'declaration')
                : statement
        if (
            declaration?.type === 'VariableDeclaration' &&
            text(declaration, 'kind') === 'const' &&
            field(declaration, 'declare') !== true
        )
            found.push(declaration)
    }
    return found
}

/**
 * A computed member's key when it is a literal: a string as written, a number as JavaScript names the property
 * (`brand[500]` is `brand["500"]`); otherwise `undefined`.
 */
function computedName(property: AstNode | undefined): string | undefined {
    if (property?.type !== 'Literal') return undefined
    const value = field(property, 'value')
    if (typeof value === 'string') return value
    if (typeof value === 'number' && Number.isFinite(value))
        return String(value)
    return undefined
}
