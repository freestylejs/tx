import {
    AtRule,
    parse,
    Root,
    Rule,
    type ChildNode,
    type Container,
    type Node,
} from 'postcss'
import valueParser from 'postcss-value-parser'
import { AnimationNames } from './animation_names.ts'
import { classTokens } from './class_tokens.ts'

/**
 * Slices Tailwind's printed stylesheet as-is: complete matching rule nodes
 * (including authored rules), their wrappers and the candidate's keyframes.
 * Identical selectors share printed nodes. Unrelated root output is not returned.
 *
 * A rule matches when its selector holds the candidate as a class token
 * (`class_tokens.ts`). The candidate's keyframes are the printed `@keyframes`
 * named, as a CSS token value (identifier or string), by its own `animation` or `animation-name` declarations,
 * after resolving `var(--x)` through the custom properties printed in the same sheet. No other declaration's value
 * takes part.
 */
export function candidateRulesFromCss(
    css: string,
    candidates: readonly string[]
): Readonly<Record<string, string | null>> {
    if (candidates.length === 0) return Object.freeze({})
    return new PrintedSheet(css).rules(candidates)
}

/**
 * One printed stylesheet, parsed and indexed once: each class token to the rules whose selectors hold it, each
 * keyframes name to its printed `@keyframes`, and each custom property to its printed values. A candidate's slice
 * then reads only its own rules, their wrappers and the custom-property chains its animation declarations resolve;
 * it never scans the sheet. Slices are kept for the life of the sheet.
 */
export class PrintedSheet {
    readonly css: string
    readonly #root: Root
    /** Document order of every indexed rule and `@keyframes`. */
    readonly #order = new Map<ChildNode, number>()
    readonly #rules = new Map<string, Rule[]>()
    readonly #selectors = new Set<string>()
    readonly #keyframes = new Map<string, AtRule[]>()
    #names: AnimationNames | null = null
    readonly #slices = new Map<string, string | null>()

    constructor(css: string) {
        this.css = css
        this.#root = parse(css)
        this.#index(this.#root.nodes)
    }

    /** Whether any indexed rule in this sheet holds `name` as a class token. */
    hasClass(name: string): boolean {
        return this.#rules.has(name)
    }

    /** Whether any indexed rule in this sheet has exact selector text `selector`. */
    hasSelector(selector: string): boolean {
        return this.#selectors.has(selector)
    }

    /** Each candidate's slice, keyed by the candidate. */
    rules(
        candidates: readonly string[]
    ): Readonly<Record<string, string | null>> {
        return Object.freeze(
            Object.fromEntries(
                candidates.map(
                    (candidate) => [candidate, this.slice(candidate)] as const
                )
            )
        )
    }

    /** Every printed node holding `candidate`'s class, with its wrappers and keyframes; `null` when there is none. */
    slice(candidate: string): string | null {
        const known = this.#slices.get(candidate)
        if (known !== undefined) return known
        const slice = this.#slice(candidate)
        this.#slices.set(candidate, slice)
        return slice
    }

    #slice(candidate: string): string | null {
        const matching = this.#rules.get(candidate)
        if (matching === undefined || matching.length === 0) return null
        const within = new Set<Node>(matching)
        // A matching rule inside another matching rule is printed as part of the outer one.
        const rules =
            matching.length === 1
                ? matching
                : matching.filter((rule) => !insideAny(rule, within))
        if (rules.length === 0) return null
        const keyframes =
            this.#keyframes.size === 0 ? [] : this.#keyframesOf(rules, within)
        const selected =
            keyframes.length === 0
                ? rules
                : [...rules, ...keyframes].sort(
                      (left, right) =>
                          (this.#order.get(left) ?? 0) -
                          (this.#order.get(right) ?? 0)
                  )
        const output = new Root({ raws: { ...this.#root.raws } })
        // Each wrapper (a layer, variant or non-matching parent rule) is copied once, without its other children.
        const copies = new Map<Container, Container>()
        for (const node of selected) {
            let parent: Container = output
            for (const wrapper of wrappersOf(node)) {
                let copy = copies.get(wrapper)
                if (copy === undefined) {
                    copy = emptyCopy(wrapper)
                    parent.append(copy)
                    copies.set(wrapper, copy)
                }
                parent = copy
            }
            parent.append(node.clone())
        }
        return output.toString()
    }

    #keyframesOf(rules: readonly Rule[], within: ReadonlySet<Node>): AtRule[] {
        const animDecls = animationDeclarationsOf(rules)
        if (animDecls.length === 0) return []
        this.#names ??= new AnimationNames(customProperties(this.#root))
        const found = new Set<string>()
        for (const [prop, value] of animDecls)
            for (const name of this.#names.read(prop, value)) found.add(name)
        const keyframes: AtRule[] = []
        for (const name of found) {
            const blocks = this.#keyframes.get(name)
            if (blocks === undefined) continue
            for (const node of blocks)
                if (!insideAny(node, within)) keyframes.push(node)
        }
        return keyframes
    }

    /** Indexes rules by class token and `@keyframes` by name, in document order; a `@keyframes` body is not entered. */
    #index(nodes: readonly ChildNode[]): void {
        for (const node of nodes) {
            if (node.type === 'atrule') {
                if (
                    node.name === 'keyframes' ||
                    node.name === '-webkit-keyframes'
                ) {
                    this.#order.set(node, this.#order.size)
                    const name = keyframesName(node.params)
                    const existing = this.#keyframes.get(name)
                    if (existing === undefined)
                        this.#keyframes.set(name, [node])
                    else existing.push(node)
                    continue
                }
            } else if (node.type === 'rule') {
                this.#order.set(node, this.#order.size)
                this.#selectors.add(node.selector)
                for (const name of classTokens(node.selector)) {
                    const rules = this.#rules.get(name)
                    if (rules === undefined) this.#rules.set(name, [node])
                    else rules.push(node)
                }
            } else continue
            if (node.nodes !== undefined) this.#index(node.nodes)
        }
    }
}

/** Whether one of `node`'s ancestors is in `nodes`. */
function insideAny(node: Node, nodes: ReadonlySet<Node>): boolean {
    for (let parent = node.parent; parent !== undefined; parent = parent.parent)
        if (nodes.has(parent)) return true
    return false
}

/** The at-rules and rules around `node`, outermost first. */
function wrappersOf(node: Node): (AtRule | Rule)[] {
    const wrappers: (AtRule | Rule)[] = []
    for (let parent = node.parent; parent !== undefined; parent = parent.parent)
        if (parent instanceof AtRule || parent instanceof Rule)
            wrappers.unshift(parent)
    return wrappers
}

/** Shallow copy of PostCSS `raws` (primitives and `{ value, raw }` records), avoiding `structuredClone`. */
function copyRaws<T extends Record<string, unknown>>(raws: T): T {
    const out: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(raws)) {
        out[key] =
            value !== null && typeof value === 'object'
                ? { ...(value as Record<string, unknown>) }
                : value
    }
    return out as T
}

/** A wrapper as printed, without its children. */
function emptyCopy(wrapper: AtRule | Rule): Container {
    const raws = copyRaws(wrapper.raws as Record<string, unknown>)
    return wrapper instanceof AtRule
        ? new AtRule({ name: wrapper.name, params: wrapper.params, raws })
        : new Rule({ selector: wrapper.selector, raws })
}

/** A keyframes name by CSS token value: the string `"wave"` and the identifier `wave` both name `wave`. */
function keyframesName(params: string): string {
    const token = valueParser(params).nodes.find(
        (node) => node.type === 'word' || node.type === 'string'
    )
    return token?.value ?? params.trim()
}

/** Every custom property the sheet prints, with each value it is printed with. */
function customProperties(root: Root): ReadonlyMap<string, readonly string[]> {
    const properties = new Map<string, string[]>()
    root.walkDecls((declaration) => {
        if (!declaration.prop.startsWith('--')) return
        let values = properties.get(declaration.prop)
        if (values === undefined) {
            values = []
            properties.set(declaration.prop, values)
        }
        values.push(declaration.value)
    })
    return properties
}

/** The only CSS properties that reference keyframes. */
const ANIMATION_PROPERTIES = /^(?:animation|animation-name)$/iu

/** Collects `animation` and `animation-name` declarations from `nodes` without touching custom properties. */
function animationDeclarationsOf(
    nodes: readonly ChildNode[]
): [string, string][] {
    const decls: [string, string][] = []
    for (const node of nodes)
        if (node.type === 'rule' || node.type === 'atrule')
            node.walkDecls(ANIMATION_PROPERTIES, (declaration) => {
                decls.push([declaration.prop, declaration.value])
            })
    return decls
}
