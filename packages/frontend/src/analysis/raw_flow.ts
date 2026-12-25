/**
 * Raw class consumers (docs/guides/styling.md "Passing styles around", TX1502/TX1504): the places a value becomes
 * class text — a JSX `className`/`class` attribute, a `className`/`class` property or assignment, `clsx`,
 * `classnames`, `cx`, `cva`, `twMerge`, a tagged template — and the static references that reach each one through the
 * module's own dataflow: aliases, conditionals, helpers' return values, parameters at their call sites, closures and
 * containers (object fields, array items, destructuring). The compiler designates the references and decides; the
 * frontend only finds them. What the flow does not follow (an imported helper, an unknown callback such as
 * `[style].map(clsx)`, a property written and read elsewhere) contributes nothing, silently.
 */
import {
    child,
    children,
    flag,
    forEachChild,
    isIdentifier,
    type AstNode,
} from '../ast.ts'
import type { ScopeTracker } from '../scope/scope_tracker.ts'
import type { FacadeScan } from './facade.ts'
import type { Range, RawUse, ValueNode } from './module_analysis.ts'
import type { ModuleRecords } from './module_records.ts'
import { rangeOf, staticKey, unwrap, type ParentIndex } from './syntax.ts'
import type { ValueReader } from './value_reader.ts'
import {
    EMPTY_ENV,
    type Env,
    FUNCTIONS,
    MAX_DEPTH,
    NONE,
    RawValues,
} from './raw_values.ts'

/** Raw class functions by name, wherever they come from. */
const RAW_CALLS: ReadonlySet<string> = new Set([
    'clsx',
    'classnames',
    'classNames',
    'cva',
    'cx',
    'twMerge',
])

/** Packages whose every import is a raw class function, whatever its local name (`import cn from 'clsx'`). */
const RAW_PACKAGES =
    /^(?:clsx|classnames|class-variance-authority|tailwind-merge)(?:\/|$)/u

const CLASS_PROPERTIES: ReadonlySet<string> = new Set(['className', 'class'])

export class RawFlow {
    readonly #program: AstNode
    readonly #tracker: ScopeTracker
    readonly #parents: ParentIndex
    readonly #facade: FacadeScan
    readonly #records: ModuleRecords
    readonly #raw: RawValues
    readonly #uses: RawUse[] = []
    readonly #reported = new Set<string>()

    constructor(input: {
        program: AstNode
        tracker: ScopeTracker
        parents: ParentIndex
        facade: FacadeScan
        records: ModuleRecords
        values: ValueReader
    }) {
        this.#program = input.program
        this.#tracker = input.tracker
        this.#parents = input.parents
        this.#facade = input.facade
        this.#records = input.records
        this.#raw = new RawValues(input)
    }

    /** Every raw consumer a static reference reaches, in source order. */
    uses(): readonly RawUse[] {
        this.#walk(this.#program, EMPTY_ENV, null, 0)
        return this.#uses.toSorted(
            (left, right) => left.range[0] - right.range[0]
        )
    }

    /**
     * Walks `node` under `env`. At the top level (`site` null) every sink reports what reaches it and every call of a
     * local function is followed into its body with its arguments bound. Inside such a call (`site` the outermost call)
     * a sink reports only what the arguments brought, at the call site.
     */
    #walk(
        node: AstNode,
        env: Env,
        site: { range: Range; path: string } | null,
        depth: number
    ): void {
        for (const sink of this.#sinks(node)) this.#sink(sink, env, site)
        if (node.type === 'CallExpression' && depth < MAX_DEPTH)
            this.#effects(node, env, site, depth)
        forEachChild(node, (item) => this.#walk(item, env, site, depth))
    }

    #sink(
        sink: { expression: AstNode; consumer: string },
        env: Env,
        site: { range: Range; path: string } | null
    ): void {
        let leaves = this.#raw.leavesOf(
            this.#raw.evaluate(sink.expression, env)
        )
        if (site) {
            const own = new Set(
                this.#raw
                    .leavesOf(this.#raw.evaluate(sink.expression, EMPTY_ENV))
                    .map(keyOf)
            )
            leaves = leaves.filter((leaf) => !own.has(keyOf(leaf)))
        }
        if (leaves.length === 0) return
        const range = site?.range ?? rangeOf(sink.expression)
        const consumer = site
            ? `${site.path} → ${sink.consumer}`
            : sink.consumer
        const key = `${range[0]}:${range[1]}:${consumer}`
        if (this.#reported.has(key)) return
        this.#reported.add(key)
        this.#uses.push({ value: valueOf(leaves, range), consumer, range })
    }

    /** A call of a local function: its body walked with the arguments bound, at the outermost call site. */
    #effects(
        call: AstNode,
        env: Env,
        site: { range: Range; path: string } | null,
        depth: number
    ): void {
        const args = this.#raw.argumentsOf(call, env)
        if (args.every((value) => this.#raw.leavesOf(value).length === 0))
            return
        const callee = child(call, 'callee')
        for (const atom of callee ? this.#raw.evaluate(callee, env) : NONE) {
            if (atom.kind !== 'fn' || this.#raw.calling.includes(atom.node))
                continue
            const bound = this.#raw.bindCall(atom.node, args, env)
            const name = calleeName(callee!)
            const here = site
                ? { range: site.range, path: `${site.path} → ${name}()` }
                : { range: rangeOf(call), path: `${name}()` }
            this.#raw.calling.push(atom.node)
            try {
                const body = child(atom.node, 'body')
                if (body) this.#walk(body, bound, here, depth + 1)
            } finally {
                this.#raw.calling.pop()
            }
        }
    }

    /** The raw consumers `node` itself is: the expressions it hands to class text, each with the consumer's name. */
    #sinks(node: AstNode): { expression: AstNode; consumer: string }[] {
        switch (node.type) {
            case 'JSXAttribute': {
                const name = child(node, 'name')
                const value = child(node, 'value')
                const expression =
                    value?.type === 'JSXExpressionContainer'
                        ? child(value, 'expression')
                        : undefined
                return isIdentifier(name) &&
                    CLASS_PROPERTIES.has(name.name) &&
                    expression &&
                    expression.type !== 'JSXEmptyExpression'
                    ? [{ expression, consumer: name.name }]
                    : []
            }
            case 'Property': {
                if (
                    this.#parents.placement(node)?.parent.type ===
                    'ObjectPattern'
                )
                    return []
                const key = staticKey(node)
                const value = child(node, 'value')
                return key !== undefined &&
                    CLASS_PROPERTIES.has(key) &&
                    value &&
                    !flag(node, 'method') &&
                    !FUNCTIONS.has(value.type)
                    ? [{ expression: value, consumer: `${key} property` }]
                    : []
            }
            case 'AssignmentExpression': {
                const target = child(node, 'left')
                const property =
                    target?.type === 'MemberExpression' &&
                    !flag(target, 'computed')
                        ? child(target, 'property')
                        : undefined
                const value = child(node, 'right')
                return isIdentifier(property) &&
                    CLASS_PROPERTIES.has(property.name) &&
                    value
                    ? [
                          {
                              expression: value,
                              consumer: `${property.name} property`,
                          },
                      ]
                    : []
            }
            case 'CallExpression': {
                const name = this.#rawCall(child(node, 'callee'))
                return name === null
                    ? []
                    : children(node, 'arguments').map((argument) => ({
                          expression:
                              argument.type === 'SpreadElement'
                                  ? child(argument, 'argument')!
                                  : argument,
                          consumer: `${name}()`,
                      }))
            }
            case 'TaggedTemplateExpression': {
                const tag = child(node, 'tag')
                if (tag && this.#isTx(tag)) return []
                return children(
                    child(node, 'quasi') ?? node,
                    'expressions'
                ).map((expression) => ({
                    expression,
                    consumer: 'tagged template',
                }))
            }
            default:
                return []
        }
    }

    /** The raw class function a callee names (`clsx`, or any import of clsx, classnames, cva, tailwind-merge), else null. */
    #rawCall(callee: AstNode | undefined): string | null {
        const node = unwrap(callee)
        if (!isIdentifier(node)) return null
        const symbol = this.#tracker.symbolOf(node)
        const imported = symbol ? this.#records.importOf(symbol) : undefined
        if (
            imported &&
            RAW_PACKAGES.test(
                this.#records.imports[imported.import]?.specifier ?? ''
            )
        )
            return node.name
        if (
            RAW_CALLS.has(node.name) &&
            (!symbol || imported || symbol.isModuleBinding)
        )
            return node.name
        return null
    }

    #isTx(node: AstNode): boolean {
        const inner = unwrap(node)
        if (!inner) return false
        if (isIdentifier(inner))
            return this.#facade.hasBinding(this.#tracker.symbolOf(inner))
        const object =
            inner.type === 'MemberExpression'
                ? child(inner, 'object')
                : undefined
        return object !== undefined && this.#isTx(object)
    }
}

const keyOf = (node: ValueNode): string =>
    `${node.kind}:${node.range[0]}:${node.range[1]}`

/** One leaf as itself; several as a list, in source order, each once. */
function valueOf(leaves: readonly ValueNode[], range: Range): ValueNode {
    const unique = [
        ...new Map(leaves.map((leaf) => [keyOf(leaf), leaf])).values(),
    ].sort((left, right) => left.range[0] - right.range[0])
    return unique.length === 1
        ? unique[0]!
        : { kind: 'list', elements: unique, range }
}

function calleeName(callee: AstNode): string {
    const node = unwrap(callee)
    if (isIdentifier(node)) return node.name
    const property =
        node?.type === 'MemberExpression' ? child(node, 'property') : undefined
    return isIdentifier(property) ? property.name : 'a function'
}
