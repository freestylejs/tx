/** Tailwind's own modules, with each comparison of two values and each member they read by a value shown to the oracle. */
import { realpathSync } from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isRecord } from './guards.ts'
import type { Parse } from './words.ts'

/** What hears what the instrumented modules do. */
export interface ModuleObserver {
    /** Two values are compared: by an operator, or by a `switch` with one of its cases. */
    compared(left: unknown, right: unknown): void
    /** A member of `object` is read, or written, by the value `key`. */
    member(object: unknown, key: unknown): void
}

/** The global an instrumented module calls. */
const ORACLE = '__oracle'

type Operator = '===' | '!==' | '==' | '!=' | 'in'

const OPERATORS: readonly Operator[] = ['===', '!==', '==', '!=', 'in']

const isOperator = (value: unknown): value is Operator =>
    OPERATORS.some((operator) => operator === value)

type Node = Readonly<Record<string, unknown>>

interface Span {
    readonly start: number
    readonly end: number
}

function spanOf({ start, end }: Node): Span {
    if (typeof start !== 'number' || typeof end !== 'number')
        throw new Error('a syntax tree without places')
    return { start, end }
}

/**
 * An operand no text or number of a value stands in: a literal that is neither (`null`, `true`, a pattern), the name of a
 * private field, or an operator's other result. A number literal counts: a value parsed to a number is compared with it.
 */
const isPlain = (node: Node): boolean =>
    (node['type'] === 'Literal' &&
        typeof node['value'] !== 'string' &&
        typeof node['value'] !== 'number') ||
    node['type'] === 'PrivateIdentifier' ||
    (node['type'] === 'UnaryExpression' && node['operator'] !== '+')

/** Whether the chain `node` ends ends early when one of its parts is nullish (`a?.b` in `a?.b[c]`). */
function isShort(node: Node): boolean {
    const { type, optional, object, callee } = node
    if (type !== 'MemberExpression' && type !== 'CallExpression') return false
    const before = type === 'CallExpression' ? callee : object
    return optional === true || (isRecord(before) && isShort(before))
}

interface Edit {
    readonly at: number
    /** How much of the source it replaces. */
    readonly length: number
    readonly text: string
    /** Of edits in one place, what is first: what closes, the innermost first; then what opens, the outermost first. */
    readonly order: readonly number[]
}

/** The numbers of the `switch` statements and member reads, over every module. */
let sites = 0

/** The edits that show a module's comparisons and member reads. */
class ModuleEdits {
    readonly #source: string
    readonly #edits: Edit[] = []

    constructor(source: string, tree: unknown) {
        this.#source = source
        this.#visit(tree, false)
    }

    apply(): string {
        this.#edits.sort((a, b) => a.at - b.at || inOrder(a.order, b.order))
        let text = ''
        let from = 0
        for (const { at, length, text: inserted } of this.#edits) {
            text += this.#source.slice(from, at) + inserted
            from = at + length
        }
        return text + this.#source.slice(from)
    }

    /** `constructed`: a call's parentheses in `node` would be those of the `new` it stands after. */
    #visit(node: unknown, constructed: boolean): void {
        if (Array.isArray(node)) {
            for (const item of node) this.#visit(item, false)
            return
        }
        if (!isRecord(node)) return
        const { type, object, callee } = node
        if (type === 'BinaryExpression') this.#comparison(node)
        if (type === 'SwitchStatement') this.#switch(node)
        if (type === 'MemberExpression' && !constructed) this.#member(node)
        if (type === 'VariableDeclarator')
            this.#destructure(node['id'], node['init'])
        if (type === 'AssignmentExpression')
            this.#destructure(node['left'], node['right'])
        for (const value of Object.values(node))
            this.#visit(
                value,
                (type === 'NewExpression' && value === callee) ||
                    (type === 'MemberExpression' &&
                        constructed &&
                        value === object)
            )
    }

    #comparison(node: Node): void {
        const { operator, left, right } = node
        if (!isOperator(operator) || !isRecord(left) || !isRecord(right)) return
        if (isPlain(left) || isPlain(right)) return
        const from = spanOf(left).end
        const at = this.#source.indexOf(operator, from)
        if (at < 0 || at >= spanOf(right).start)
            throw new Error(`no ${operator} between its operands`)
        this.#around(spanOf(node), `compare(${JSON.stringify(operator)},`, ')')
        this.#edits.push({
            at,
            length: operator.length,
            text: ',',
            order: [1],
        })
    }

    #switch({ discriminant, cases }: Node): void {
        if (!isRecord(discriminant) || !Array.isArray(cases)) return
        const tests = cases
            .map((item: unknown) => (isRecord(item) ? item['test'] : null))
            .filter(isRecord)
            .filter((test) => !isPlain(test))
        if (tests.length === 0) return
        const site = sites++
        this.#around(spanOf(discriminant), `switched(${site},(`, '))')
        for (const test of tests)
            this.#around(spanOf(test), `matched(${site},(`, '))')
    }

    #member(node: Node): void {
        const { computed, optional, object, property } = node
        if (computed !== true || !isRecord(object) || !isRecord(property))
            return
        if (object['type'] === 'Super') return
        const site = sites++
        const short = optional !== true && isShort(object)
        this.#around(spanOf(object), `object(${site},(`, short ? '))?.' : '))')
        this.#around(spanOf(property), `key(${site},(`, '))')
    }

    /** Each computed property of a pattern reads the same value the initializer or assignment gives it. */
    #destructure(pattern: unknown, value: unknown): void {
        if (
            !isRecord(pattern) ||
            pattern['type'] !== 'ObjectPattern' ||
            !isRecord(value)
        )
            return
        const properties = pattern['properties']
        if (!Array.isArray(properties)) return
        for (const property of properties) {
            if (
                !isRecord(property) ||
                property['type'] !== 'Property' ||
                property['computed'] !== true
            )
                continue
            const key = property['key']
            if (!isRecord(key)) continue
            const site = sites++
            this.#around(spanOf(value), `object(${site},(`, '))')
            this.#around(spanOf(key), `key(${site},(`, '))')
        }
    }

    /** A call of the oracle's `open` around a span. */
    #around({ start, end }: Span, open: string, close: string): void {
        const age = this.#edits.length
        this.#edits.push(
            {
                at: start,
                length: 0,
                // `case"x"`: what opens is no part of the word before it.
                text: ` globalThis.${ORACLE}.${open}`,
                order: [2, -end, age],
            },
            { at: end, length: 0, text: close, order: [0, -start, -age] }
        )
    }
}

function inOrder(a: readonly number[], b: readonly number[]): number {
    for (const [at, first] of a.entries()) {
        const order = first - (b[at] ?? 0)
        if (order !== 0) return order
    }
    return 0
}

/** `source` with each comparison of two values, and each member it reads by a value, shown. */
export const instrumented = (source: string, parse: Parse): string =>
    new ModuleEdits(source, parse(source)).apply()

/** What an instrumented module calls: what its own code did, beside telling `observer`. */
class Oracle {
    readonly #observer: ModuleObserver
    /** The value each `switch` was last entered with. */
    readonly #switched = new Map<unknown, unknown>()
    /** The objects of the member reads under way, by site: a key may read by the same site again. */
    readonly #objects = new Map<unknown, unknown[]>()

    constructor(observer: ModuleObserver) {
        this.#observer = observer
    }

    readonly compare = (
        operator: unknown,
        left: unknown,
        right: unknown
    ): boolean => {
        this.#observer.compared(left, right)
        switch (operator) {
            case '===':
                return left === right
            case '!==':
                return left !== right
            case '==':
                // oxlint-disable-next-line eqeqeq -- the module's own operator
                return left == right
            case '!=':
                // oxlint-disable-next-line eqeqeq -- the module's own operator
                return left != right
            case 'in':
                return Reflect.has(Object(right), keyOf(left))
            default:
                throw new Error(`no comparison ${String(operator)}`)
        }
    }

    readonly switched = (site: unknown, value: unknown): unknown => {
        this.#switched.set(site, value)
        return value
    }

    readonly matched = (site: unknown, value: unknown): unknown => {
        this.#observer.compared(this.#switched.get(site), value)
        return value
    }

    readonly object = (site: unknown, value: unknown): unknown => {
        // The key of a nullish one is never read.
        if (value !== null && value !== undefined) {
            const objects = this.#objects.get(site)
            if (objects === undefined) this.#objects.set(site, [value])
            else objects.push(value)
        }
        return value
    }

    readonly key = (site: unknown, value: unknown): unknown => {
        const objects = this.#objects.get(site)
        if (objects !== undefined && objects.length > 0)
            this.#observer.member(objects.pop(), value)
        return value
    }
}

const keyOf = (value: unknown): PropertyKey =>
    typeof value === 'symbol' ? value : String(value)

/** Instruments every module under `directory` that is loaded from here on. */
export function instrumentModules(
    directory: string,
    parse: Parse,
    observer: ModuleObserver
): void {
    Reflect.set(globalThis, ORACLE, new Oracle(observer))
    const root = realpathSync(directory) + path.sep
    registerHooks({
        load(url, context, next) {
            const loaded = next(url, context)
            if (
                loaded.format !== 'module' ||
                !url.startsWith('file:') ||
                !fileURLToPath(url).startsWith(root)
            )
                return loaded
            const { source } = loaded
            if (source === undefined || source === null)
                throw new Error(`${url} has no source`)
            const text =
                typeof source === 'string'
                    ? source
                    : new TextDecoder().decode(source)
            return { ...loaded, source: instrumented(text, parse) }
        },
    })
}
