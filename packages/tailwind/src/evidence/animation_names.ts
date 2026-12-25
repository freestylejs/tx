import valueParser from 'postcss-value-parser'

/**
 * A resolved value: substituted nodes; `null` when it is invalid; or, while a cycle is being unwound, the position on
 * the substitution chain of the property the cycle returned to.
 */
type Resolved = readonly valueParser.Node[] | null | number

/** One printed value currently being expanded on the substitution chain. */
interface ChainEntry {
    readonly name: string
    readonly value: readonly valueParser.Node[]
}

/**
 * The keyframes names a printed `animation` or `animation-name` declaration refers to.
 *
 * `var()` substitutes parsed nodes from the same printed sheet, transitively and with every printed alternative
 * (CSS Custom Properties Level 1, https://www.w3.org/TR/css-variables-1/#using-variables). A `var()` whose property
 * is printed takes the property's valid values; its fallback is taken only when the property is not printed or one
 * of its printed values is invalid on this chain. Identical resolved spellings count once.
 *
 * Cycles follow the substitution chain, as a browser meets them on one element
 * (https://www.w3.org/TR/css-variables-1/#cycles): a `var()` whose property is already on the chain closes a cycle,
 * which makes every property from that one to here invalid, so the `var()` that put that property on the chain takes
 * its fallback. When a property is met again through another property on the chain, it is a cycle and also stands for
 * its own printed values that are not on the chain, as a parent element's value would; a direct self-reference is only
 * a cycle. Only the branch taken counts: a fallback that is not taken is never followed.
 *
 * The resulting tokens are read as CSS Animations Level 1 defines them:
 *
 * - `animation-name` (https://www.w3.org/TR/css-animations-1/#animation-name): every comma item is a
 *   `<keyframes-name>`, an identifier or a string. `none` and the CSS-wide keywords are not names.
 * - `animation` (https://www.w3.org/TR/css-animations-1/#animation): within each comma item, a token belongs to the
 *   first subproperty, in the order the shorthand lists them, whose grammar accepts it and that the item has not
 *   filled yet: the first `<time>` is the duration and the second the delay, then `<easing-function>`,
 *   `<single-animation-iteration-count>`, `<single-animation-direction>`, `<single-animation-fill-mode>` (which takes
 *   `none` before it can be a name), `<single-animation-play-state>`. The identifier or string left over is the name.
 *
 * The keyword tables are CSS grammar, not Tailwind knowledge.
 */
export class AnimationNames {
    readonly #properties: ReadonlyMap<string, readonly string[]>
    readonly #parsed = new Map<
        string,
        readonly (readonly valueParser.Node[])[]
    >()

    /** `properties` are the custom properties the sheet prints, each with every value it is printed with. */
    constructor(properties: ReadonlyMap<string, readonly string[]>) {
        this.#properties = properties
    }

    /** The names a declaration `property: value` refers to; nothing for any other property. */
    read(property: string, value: string): readonly string[] {
        const kind = property.toLowerCase()
        if (kind !== 'animation' && kind !== 'animation-name') return []
        const names = new Set<string>()
        for (const resolved of this.#resolve(valueParser(value).nodes, [])) {
            if (resolved === null || typeof resolved === 'number') continue
            for (const item of items(resolved))
                for (const name of kind === 'animation'
                    ? shorthandNames(item)
                    : nameList(item))
                    names.add(name)
        }
        return [...names]
    }

    /** Every distinct resolved spelling of `nodes` on the substitution `chain`. */
    #resolve(
        nodes: readonly valueParser.Node[],
        chain: readonly ChainEntry[]
    ): readonly Resolved[] {
        let values: readonly Resolved[] = [[]]
        for (const node of nodes)
            values = joined(values, this.#substitute(node, chain))
        return values
    }

    #substitute(
        node: valueParser.Node,
        chain: readonly ChainEntry[]
    ): readonly Resolved[] {
        if (node.type !== 'function') return [[node]]
        if (node.value.toLowerCase() === 'var')
            return this.#variable(node.nodes, chain)
        return this.#resolve(node.nodes, chain).map((nodes) =>
            nodes === null || typeof nodes === 'number'
                ? nodes
                : [{ ...node, nodes: [...nodes] }]
        )
    }

    /** `var(--name, fallback)`: the valid values of `--name` on this chain, and the fallback when one is missing or invalid. */
    #variable(
        nodes: readonly valueParser.Node[],
        chain: readonly ChainEntry[]
    ): readonly Resolved[] {
        const name = variableName(nodes)
        if (name === undefined) return [null]
        const repeated = lastIndexOfName(chain, name)
        if (repeated >= 0 && repeated === chain.length - 1) return [repeated]
        const position = chain.length
        const printed = this.#printedValues(name)
        const remaining =
            repeated < 0
                ? printed
                : printed.filter(
                      (value) =>
                          !chain.some(
                              (entry) =>
                                  entry.name === name && entry.value === value
                          )
                  )
        const expanded = remaining
            .flatMap((value) =>
                this.#resolve(value, [...chain, { name, value }])
            )
            // A cycle that returned to this property makes this printed value invalid.
            .map((value) => (value === position ? null : value))
        const alternatives = repeated >= 0 ? [repeated, ...expanded] : expanded
        const values =
            remaining.length > 1 || (repeated >= 0 && expanded.length > 0)
                ? distinct(alternatives)
                : alternatives
        const valid = values.filter((value) => value !== null)
        if (valid.length > 0 && valid.length === values.length) return valid
        const comma = nodes.findIndex(isComma)
        const fallback =
            comma < 0 ? [null] : this.#resolve(nodes.slice(comma + 1), chain)
        return distinct([...valid, ...fallback])
    }

    /** The distinct values `name` is printed with, each parsed once; none when the sheet does not print it. */
    #printedValues(name: string): readonly (readonly valueParser.Node[])[] {
        const known = this.#parsed.get(name)
        if (known !== undefined) return known
        const values = [...new Set(this.#properties.get(name))].map(
            (text) => valueParser(text).nodes
        )
        this.#parsed.set(name, values)
        return values
    }
}

/** The custom property a `var()` call names, or `undefined` when its first argument is not one word. */
function variableName(nodes: readonly valueParser.Node[]): string | undefined {
    const comma = nodes.findIndex(isComma)
    const argument = nodes
        .slice(0, comma < 0 ? nodes.length : comma)
        .filter((node) => node.type !== 'space' && node.type !== 'comment')
    const first = argument[0]
    return argument.length === 1 && first?.type === 'word'
        ? first.value
        : undefined
}

function isComma(node: valueParser.Node): boolean {
    return node.type === 'div' && node.value === ','
}

function lastIndexOfName(chain: readonly ChainEntry[], name: string): number {
    for (let index = chain.length - 1; index >= 0; index--)
        if (chain[index]?.name === name) return index
    return -1
}

/**
 * Every value followed by every substitution. With several values on both sides each spelling is kept once; with one
 * value on a side the product is distinct already. An unwinding cycle outranks invalidity, and of two cycles the one
 * returning further up the chain wins, because it invalidates more.
 */
function joined(
    values: readonly Resolved[],
    substitutions: readonly Resolved[]
): readonly Resolved[] {
    const product = values.flatMap((value) =>
        value === null &&
        !substitutions.some((substitution) => typeof substitution === 'number')
            ? [null]
            : substitutions.map((substitution) => followed(value, substitution))
    )
    return values.length > 1 && substitutions.length > 1
        ? distinct(product)
        : product
}

function followed(value: Resolved, substitution: Resolved): Resolved {
    if (typeof value === 'number')
        return typeof substitution === 'number'
            ? Math.min(value, substitution)
            : value
    if (typeof substitution === 'number') return substitution
    if (value === null || substitution === null) return null
    return [...value, ...substitution]
}

/** `values` with identical spellings, token boundaries included, kept once. */
function distinct(values: readonly Resolved[]): readonly Resolved[] {
    const unique = new Map<string, Resolved>()
    for (const value of values) {
        const key =
            value === null
                ? 'invalid'
                : typeof value === 'number'
                  ? `cycle ${value}`
                  : JSON.stringify(spelling(value))
        if (!unique.has(key)) unique.set(key, value)
    }
    return [...unique.values()]
}

type Spelling = readonly (
    | readonly [string, string]
    | readonly [string, string, Spelling]
)[]

function spelling(nodes: readonly valueParser.Node[]): Spelling {
    return nodes.map((node) =>
        node.type === 'function'
            ? [node.type, node.value, spelling(node.nodes)]
            : [node.type, valueParser.stringify(node)]
    )
}

const CSS_WIDE = new Set([
    'inherit',
    'initial',
    'unset',
    'revert',
    'revert-layer',
])
const EASING = new Set([
    'linear',
    'ease',
    'ease-in',
    'ease-out',
    'ease-in-out',
    'step-start',
    'step-end',
])
const EASING_FUNCTIONS = new Set(['cubic-bezier', 'steps', 'linear'])
const DIRECTION = new Set([
    'normal',
    'reverse',
    'alternate',
    'alternate-reverse',
])
const FILL_MODE = new Set(['none', 'forwards', 'backwards', 'both'])
const PLAY_STATE = new Set(['running', 'paused'])
const TIME = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?m?s$/iu
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu
const IDENTIFIER = /^(?:--|-?[A-Za-z_\u0080-￿])/u

/** A shorthand token: an identifier or number word, a string, or a function. */
interface Token {
    readonly kind: 'word' | 'string' | 'function'
    readonly value: string
}

/** The subproperties of the shorthand other than the name, in the order it lists them. */
const SLOTS: readonly {
    readonly accepts: (token: Token) => boolean
    readonly capacity: number
}[] = [
    {
        accepts: (token) => isWord(token) && TIME.test(token.value),
        capacity: 2,
    },
    { accepts: (token) => isEasing(token), capacity: 1 },
    {
        accepts: (token) =>
            isWord(token) &&
            (NUMBER.test(token.value) || keyword(token) === 'infinite'),
        capacity: 1,
    },
    { accepts: (token) => inSet(token, DIRECTION), capacity: 1 },
    { accepts: (token) => inSet(token, FILL_MODE), capacity: 1 },
    { accepts: (token) => inSet(token, PLAY_STATE), capacity: 1 },
]

function shorthandNames(item: readonly Token[]): string[] {
    const filled = SLOTS.map(() => 0)
    const names: string[] = []
    for (const token of item) {
        const slot = SLOTS.findIndex(
            (candidate, index) =>
                candidate.accepts(token) &&
                (filled[index] ?? 0) < candidate.capacity
        )
        if (slot >= 0) filled[slot] = (filled[slot] ?? 0) + 1
        else if (isName(token)) names.push(token.value)
    }
    return names
}

function nameList(item: readonly Token[]): string[] {
    return item.filter((token) => isName(token)).map((token) => token.value)
}

function isWord(token: Token): boolean {
    return token.kind === 'word'
}

function keyword(token: Token): string {
    return token.kind === 'word' ? token.value.toLowerCase() : ''
}

function inSet(token: Token, set: ReadonlySet<string>): boolean {
    return set.has(keyword(token))
}

function isEasing(token: Token): boolean {
    return token.kind === 'function'
        ? EASING_FUNCTIONS.has(token.value.toLowerCase())
        : inSet(token, EASING)
}

/** An identifier or a string that is not `none` or a CSS-wide keyword. */
function isName(token: Token): boolean {
    if (token.kind === 'string') return true
    if (token.kind !== 'word' || !IDENTIFIER.test(token.value)) return false
    const lower = token.value.toLowerCase()
    return lower !== 'none' && !CSS_WIDE.has(lower)
}

/** The comma-separated items of a resolved value, each as its tokens. */
function items(nodes: readonly valueParser.Node[]): Token[][] {
    const result: Token[][] = [[]]
    for (const node of nodes) {
        if (isComma(node)) result.push([])
        else if (
            node.type === 'word' ||
            node.type === 'string' ||
            node.type === 'function'
        )
            result[result.length - 1]?.push({
                kind: node.type,
                value: node.value,
            })
    }
    return result
}
