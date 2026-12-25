/**
 * The abstract values of the raw class flow (raw_flow.ts): what an expression may evaluate to as far as styles go —
 * static references (`tx.*` calls, imports and their members), containers (object fields, array items) and local
 * functions — through aliases, conditionals, helpers' returns at their call sites, parameters, defaults, closures and
 * destructuring. A call is followed at most {@link MAX_DEPTH} deep and never into a function already being called.
 */
import {
    child,
    children,
    field,
    flag,
    forEachChild,
    isAstNode,
    isIdentifier,
    text,
    type AstNode,
} from '../ast.ts'
import type { ScopeTracker } from '../scope/scope_tracker.ts'
import type { FacadeScan } from './facade.ts'
import type { Range, ValueNode } from './module_analysis.ts'
import type { ModuleRecords } from './module_records.ts'
import { rangeOf, staticKey, unwrap, type ParentIndex } from './syntax.ts'
import type { ValueReader } from './value_reader.ts'

/** How many parameters after a spread argument may take its values. */
const SPREAD_PARAMETERS = 8

/** How many helper calls deep a value or an effect is followed. */
export const MAX_DEPTH = 4

export const FUNCTIONS: ReadonlySet<string> = new Set([
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
])

/** An abstract value: what an expression may evaluate to, as far as styles go. */
export type Atom =
    | { readonly kind: 'ref'; readonly node: ValueNode }
    | {
          readonly kind: 'object'
          readonly fields: ReadonlyMap<string, Value>
          /** Values under keys not known statically. */
          readonly rest: Value
      }
    | {
          readonly kind: 'array'
          readonly items: readonly Value[]
          readonly rest: Value
      }
    | { readonly kind: 'fn'; readonly node: AstNode }
export type Value = readonly Atom[]

export const NONE: Value = []

/** Parameter and variable values of one evaluation, by declaring identifier node. */
export type Env = ReadonlyMap<AstNode, Value>

export const EMPTY_ENV: Env = new Map()

export const union = (...values: Value[]): Value => values.flat()

/** The pattern nodes between a declared identifier and its declarator. */
const PATTERN_PARTS: ReadonlySet<string> = new Set([
    'ObjectPattern',
    'ArrayPattern',
    'AssignmentPattern',
    'RestElement',
    'Property',
])

export class RawValues {
    readonly #tracker: ScopeTracker
    readonly #parents: ParentIndex
    readonly #facade: FacadeScan
    readonly #records: ModuleRecords
    readonly #values: ValueReader
    readonly #moduleValues = new Map<AstNode, Value>()
    readonly #evaluating = new Set<AstNode>()
    /** The functions being called, to cut recursion. */
    readonly calling: AstNode[] = []

    constructor(input: {
        tracker: ScopeTracker
        parents: ParentIndex
        facade: FacadeScan
        records: ModuleRecords
        values: ValueReader
    }) {
        this.#tracker = input.tracker
        this.#parents = input.parents
        this.#facade = input.facade
        this.#records = input.records
        this.#values = input.values
    }

    /** What `node` may evaluate to under `env`. */
    evaluate(node: AstNode, env: Env): Value {
        return this.#eval(node, env)
    }

    /** The static references a value holds, through its containers. */
    leavesOf(value: Value): ValueNode[] {
        return this.#leaves(value)
    }

    /** The values of a call's arguments. */
    argumentsOf(call: AstNode, env: Env): Value[] {
        return this.#arguments(call, env)
    }

    /** The environment of a call of `fn` with `args`. */
    bindCall(fn: AstNode, args: readonly Value[], env: Env): Env {
        return this.#bind(fn, args, env)
    }

    /** The static references a value holds, through its containers. */
    #leaves(value: Value, seen = new Set<Atom>()): ValueNode[] {
        const leaves: ValueNode[] = []
        for (const atom of value) {
            if (seen.has(atom)) continue
            seen.add(atom)
            if (atom.kind === 'ref') leaves.push(atom.node)
            else if (atom.kind === 'object') {
                for (const item of atom.fields.values())
                    leaves.push(...this.#leaves(item, seen))
                leaves.push(...this.#leaves(atom.rest, seen))
            } else if (atom.kind === 'array') {
                for (const item of atom.items)
                    leaves.push(...this.#leaves(item, seen))
                leaves.push(...this.#leaves(atom.rest, seen))
            }
        }
        return leaves
    }

    #eval(input: AstNode, env: Env): Value {
        let node = unwrap(input) ?? input
        while (node.type === 'ChainExpression') {
            const inner = unwrap(child(node, 'expression'))
            if (!inner) return NONE
            node = inner
        }
        switch (node.type) {
            case 'Identifier':
                return this.#identifier(node, env)
            case 'MemberExpression':
                return this.#member(node, env)
            case 'CallExpression':
                return this.#call(node, env)
            case 'ConditionalExpression':
                return union(
                    this.#maybe(child(node, 'consequent'), env),
                    this.#maybe(child(node, 'alternate'), env)
                )
            case 'LogicalExpression':
                return text(node, 'operator') === '&&'
                    ? this.#maybe(child(node, 'right'), env)
                    : union(
                          this.#maybe(child(node, 'left'), env),
                          this.#maybe(child(node, 'right'), env)
                      )
            case 'BinaryExpression':
                return text(node, 'operator') === '+'
                    ? union(
                          this.#maybe(child(node, 'left'), env),
                          this.#maybe(child(node, 'right'), env)
                      )
                    : NONE
            case 'TemplateLiteral':
                return union(
                    ...children(node, 'expressions').map((item) =>
                        this.#eval(item, env)
                    )
                )
            case 'SequenceExpression':
                return this.#maybe(children(node, 'expressions').at(-1), env)
            case 'AssignmentExpression':
                return this.#maybe(child(node, 'right'), env)
            case 'ObjectExpression':
                return [this.#object(node, env)]
            case 'ArrayExpression':
                return [this.#array(node, env)]
            case 'ArrowFunctionExpression':
            case 'FunctionExpression':
                return [{ kind: 'fn', node }]
            default:
                return NONE
        }
    }

    #maybe(node: AstNode | undefined, env: Env): Value {
        return node ? this.#eval(node, env) : NONE
    }

    #identifier(node: AstNode, env: Env): Value {
        if (!isIdentifier(node)) return NONE
        const symbol = this.#tracker.symbolOf(node)
        if (!symbol) return NONE
        if (this.#records.importOf(symbol)) {
            const value = this.#values.read(node)
            return value.kind === 'import'
                ? [{ kind: 'ref', node: value }]
                : NONE
        }
        return union(
            ...symbol.declarations.map((declaration) =>
                this.#declared(declaration, env)
            )
        )
    }

    /** The value a declaring identifier holds: a bound parameter, a variable's initializer, a function. */
    #declared(declaration: AstNode, env: Env): Value {
        const bound = env.get(declaration)
        if (bound) return bound
        const placement = this.#parents.placement(declaration)
        if (placement?.key === 'id' && FUNCTIONS.has(placement.parent.type))
            return [{ kind: 'fn', node: placement.parent }]
        const declarator = this.#declaratorOf(declaration)
        if (!declarator) return this.#parameterDefault(declaration, env)
        const module = this.#isModuleLevel(declarator)
        const memo = module ? this.#moduleValues.get(declaration) : undefined
        if (memo) return memo
        if (this.#evaluating.has(declaration)) return NONE
        this.#evaluating.add(declaration)
        try {
            const init = child(declarator, 'init')
            const pattern = child(declarator, 'id')
            const value =
                init && pattern
                    ? (this.#bindPattern(
                          pattern,
                          this.#eval(init, env),
                          env,
                          new Map()
                      ).get(declaration) ?? NONE)
                    : NONE
            if (module) this.#moduleValues.set(declaration, value)
            return value
        } finally {
            this.#evaluating.delete(declaration)
        }
    }

    /** An unbound parameter's own default values (`{ st = s.idle }`): what it holds when no call site gives it one. */
    #parameterDefault(declaration: AstNode, env: Env): Value {
        let node = declaration
        for (
            let placement = this.#parents.placement(node);
            placement;
            placement = this.#parents.placement(node)
        ) {
            if (
                placement.key === 'params' &&
                FUNCTIONS.has(placement.parent.type)
            )
                return (
                    this.#bindPattern(node, NONE, env, new Map()).get(
                        declaration
                    ) ?? NONE
                )
            if (!PATTERN_PARTS.has(placement.parent.type)) return NONE
            node = placement.parent
        }
        return NONE
    }

    /** The `VariableDeclarator` whose pattern declares `declaration`, when it is one. */
    #declaratorOf(declaration: AstNode): AstNode | undefined {
        let node = declaration
        for (
            let placement = this.#parents.placement(node);
            placement;
            placement = this.#parents.placement(node)
        ) {
            if (placement.parent.type === 'VariableDeclarator')
                return placement.key === 'id' ? placement.parent : undefined
            if (!PATTERN_PARTS.has(placement.parent.type)) return undefined
            node = placement.parent
        }
        return undefined
    }

    #isModuleLevel(declarator: AstNode): boolean {
        const declaration = this.#parents.placement(declarator)?.parent
        const holder = declaration
            ? this.#parents.placement(declaration)?.parent
            : undefined
        return (
            holder?.type === 'Program' ||
            (holder?.type === 'ExportNamedDeclaration' &&
                this.#parents.placement(holder)?.parent.type === 'Program')
        )
    }

    #member(node: AstNode, env: Env): Value {
        const object = child(node, 'object')
        if (!object) return NONE
        const computed = flag(node, 'computed')
        const property = child(node, 'property')
        const name = !computed
            ? isIdentifier(property)
                ? property.name
                : undefined
            : property?.type === 'Literal' &&
                (typeof field(property, 'value') === 'string' ||
                    typeof field(property, 'value') === 'number')
              ? String(field(property, 'value'))
              : undefined
        return this.#project(this.#eval(object, env), name, rangeOf(node))
    }

    /** `value.name` (`name` undefined: a key not known statically). */
    #project(value: Value, name: string | undefined, range: Range): Value {
        const out: Atom[] = []
        for (const atom of value) {
            if (atom.kind === 'ref') {
                if (name !== undefined)
                    out.push({
                        kind: 'ref',
                        node: {
                            kind: 'member',
                            object: atom.node,
                            name,
                            nameRange: range,
                            range,
                        },
                    })
            } else if (atom.kind === 'object') {
                if (name === undefined)
                    out.push(...[...atom.fields.values()].flat())
                else out.push(...(atom.fields.get(name) ?? NONE))
                out.push(...atom.rest)
            } else if (atom.kind === 'array') {
                const index = name === undefined ? Number.NaN : Number(name)
                if (Number.isInteger(index) && index >= 0)
                    out.push(...(atom.items[index] ?? NONE))
                else if (name === undefined) out.push(...atom.items.flat())
                out.push(...atom.rest)
            }
        }
        return out
    }

    #call(node: AstNode, env: Env): Value {
        const callee = child(node, 'callee')
        if (!callee) return NONE
        const method = this.#facade.methodOf(node)
        if (method !== undefined) {
            // An output is class text or props, never a style; every other TX call is a static reference.
            if (method === 'className' || method === 'props') return NONE
            const value = this.#values.read(node)
            return value.kind === 'call' ? [{ kind: 'ref', node: value }] : NONE
        }
        if (this.calling.length >= MAX_DEPTH) return NONE
        const args = this.#arguments(node, env)
        const out: Atom[] = []
        for (const atom of this.#eval(callee, env)) {
            if (atom.kind !== 'fn' || this.calling.includes(atom.node)) continue
            this.calling.push(atom.node)
            try {
                out.push(
                    ...this.#returns(
                        atom.node,
                        this.#bind(atom.node, args, env)
                    )
                )
            } finally {
                this.calling.pop()
            }
        }
        return out
    }

    /** Each argument's value; from a spread on, every later parameter may take any of the remaining values. */
    #arguments(call: AstNode, env: Env): Value[] {
        const values: Value[] = []
        let tail: Value | null = null
        for (const argument of children(call, 'arguments')) {
            if (argument.type === 'SpreadElement') {
                const items = this.#project(
                    this.#maybe(child(argument, 'argument'), env),
                    undefined,
                    rangeOf(argument)
                )
                tail = union(tail ?? NONE, items)
                continue
            }
            const value = this.#eval(argument, env)
            if (tail === null) values.push(value)
            else tail = union(tail, value)
        }
        if (tail !== null)
            for (let index = 0; index < SPREAD_PARAMETERS; index += 1)
                values.push(tail)
        return values
    }

    /** The environment of a call of `fn`: `env` with its parameters bound to `args`. */
    #bind(fn: AstNode, args: readonly Value[], env: Env): Env {
        const bound = new Map(env)
        children(fn, 'params').forEach((param, index) => {
            const pattern =
                param.type === 'TSParameterProperty'
                    ? child(param, 'parameter')
                    : param
            if (!pattern) return
            const value =
                pattern.type === 'RestElement'
                    ? [
                          {
                              kind: 'array' as const,
                              items: args.slice(index),
                              rest: NONE,
                          },
                      ]
                    : (args[index] ?? NONE)
            this.#bindPattern(pattern, value, env, bound)
        })
        return bound
    }

    /** Binds a declaration pattern to `value` in `into`: identifiers, object and array patterns, defaults, rests. */
    #bindPattern(
        pattern: AstNode,
        value: Value,
        env: Env,
        into: Map<AstNode, Value>
    ): Map<AstNode, Value> {
        switch (pattern.type) {
            case 'Identifier':
                into.set(pattern, union(into.get(pattern) ?? NONE, value))
                break
            case 'AssignmentPattern': {
                const left = child(pattern, 'left')
                if (left)
                    this.#bindPattern(
                        left,
                        union(value, this.#maybe(child(pattern, 'right'), env)),
                        env,
                        into
                    )
                break
            }
            case 'RestElement': {
                const argument = child(pattern, 'argument')
                if (argument) this.#bindPattern(argument, value, env, into)
                break
            }
            case 'ObjectPattern':
                for (const property of children(pattern, 'properties')) {
                    const target =
                        property.type === 'RestElement'
                            ? child(property, 'argument')
                            : child(property, 'value')
                    if (!target) continue
                    const key =
                        property.type === 'Property'
                            ? staticKey(property)
                            : undefined
                    this.#bindPattern(
                        target,
                        property.type === 'RestElement'
                            ? value
                            : this.#project(value, key, rangeOf(property)),
                        env,
                        into
                    )
                }
                break
            case 'ArrayPattern':
                children(pattern, 'elements').forEach((element, index) => {
                    this.#bindPattern(
                        element,
                        element.type === 'RestElement'
                            ? value
                            : this.#project(
                                  value,
                                  String(index),
                                  rangeOf(element)
                              ),
                        env,
                        into
                    )
                })
                break
            default:
                break
        }
        return into
    }

    /** What a function returns: its expression body, or every `return` of its own body. */
    #returns(fn: AstNode, env: Env): Value {
        const body = child(fn, 'body')
        if (!body) return NONE
        if (body.type !== 'BlockStatement') return this.#eval(body, env)
        const out: Atom[] = []
        const visit = (node: AstNode): void => {
            if (FUNCTIONS.has(node.type)) return
            if (node.type === 'ReturnStatement')
                out.push(...this.#maybe(child(node, 'argument'), env))
            forEachChild(node, visit)
        }
        forEachChild(body, visit)
        return out
    }

    #object(node: AstNode, env: Env): Atom {
        const fields = new Map<string, Value>()
        let rest: Value = NONE
        for (const property of children(node, 'properties')) {
            if (property.type === 'SpreadElement') {
                for (const atom of this.#maybe(
                    child(property, 'argument'),
                    env
                ))
                    if (atom.kind === 'object') {
                        for (const [key, item] of atom.fields)
                            fields.set(
                                key,
                                union(fields.get(key) ?? NONE, item)
                            )
                        rest = union(rest, atom.rest)
                    } else rest = union(rest, [atom])
                continue
            }
            const value = this.#maybe(child(property, 'value'), env)
            const key = staticKey(property)
            if (key === undefined) rest = union(rest, value)
            else fields.set(key, value)
        }
        return { kind: 'object', fields, rest }
    }

    #array(node: AstNode, env: Env): Atom {
        const items: Value[] = []
        let rest: Value = NONE
        for (const element of field(node, 'elements') as unknown[]) {
            if (!isAstNode(element)) {
                items.push(NONE)
                continue
            }
            if (element.type === 'SpreadElement') {
                rest = union(
                    rest,
                    this.#project(
                        this.#maybe(child(element, 'argument'), env),
                        undefined,
                        rangeOf(element)
                    )
                )
                continue
            }
            const value = this.#eval(element, env)
            if (rest.length > 0) rest = union(rest, value)
            else items.push(value)
        }
        return { kind: 'array', items, rest }
    }
}
