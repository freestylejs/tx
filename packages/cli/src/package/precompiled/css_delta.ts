import type { AtRule, ChildNode, Container } from 'postcss'
import type { CssParse } from '../css_parse.ts'

/** Why a module's build cannot be shipped as rules appended after the foundation (TX1905). */
export class NonAdditiveCss extends Error {
    readonly reason: 'changed' | 'removed' | 'reordered'
    /** The foundation or module node concerned, on one line. */
    readonly node: string

    constructor(reason: NonAdditiveCss['reason'], node: string) {
        super(
            reason === 'changed'
                ? `the module's build changes a foundation declaration: ${node}`
                : reason === 'removed'
                  ? `the module's build drops a foundation rule: ${node}`
                  : `the module's build puts a rule before a foundation rule it would have to follow: ${node}`
        )
        this.reason = reason
        this.node = node
    }
}

/** A root layer the foundation must declare where the module's build declares it (`@layer properties;`). */
export interface LayerPromotion {
    /** The statement's layer list, as written (`properties`). */
    readonly layers: string
    /** The identity of the foundation node it comes before. */
    readonly before: string
}

export interface CssDeltaResult {
    /** The module's additive CSS: what follows the foundation. Empty when the module adds nothing. */
    readonly css: string
    readonly promotions: readonly LayerPromotion[]
}

/** Root at-rules whose order among each other does not change what applies: registrations and definitions by name. */
const ORDER_FREE_ROOT = new Set(['property', 'keyframes', 'font-face'])

const oneLine = (node: ChildNode): string => {
    const text = node.toString().replace(/\s+/gu, ' ').trim()
    return text.length > 160 ? `${text.slice(0, 157)}...` : text
}

const squash = (text: string) => text.replace(/\s+/gu, ' ').trim()

/** What a node is, regardless of its contents: two builds' nodes with one identity are the same node. */
export function identityOf(node: ChildNode): string {
    switch (node.type) {
        case 'atrule':
            return `@${node.name} ${squash(node.params)}`
        case 'rule':
            return `rule ${squash(node.selector)}`
        case 'decl':
            return `decl ${node.prop}${node.important ? ' !important' : ''}`
        default:
            return `comment ${node.text}`
    }
}

const childrenOf = (node: ChildNode): readonly ChildNode[] | null =>
    'nodes' in node && Array.isArray(node.nodes)
        ? (node.nodes as ChildNode[])
        : null

const layerNames = (node: AtRule): string[] =>
    node.params
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)

/** Whether a root node puts anything in layer `name` (or one of its sublayers). */
function referencesLayer(node: ChildNode, name: string): boolean {
    if (
        node.type === 'atrule' &&
        node.name === 'layer' &&
        layerNames(node).some(
            (layer) => layer === name || layer.startsWith(`${name}.`)
        )
    )
        return true
    return (
        childrenOf(node)?.some((child) => referencesLayer(child, name)) ?? false
    )
}

/** An empty layer statement: it orders layers and applies no style. */
const isLayerStatement = (node: ChildNode): node is AtRule =>
    node.type === 'atrule' && node.name === 'layer' && node.nodes === undefined

/** A root node whose relative order to unlayered style rules is irrelevant. */
const isOrderFreeRoot = (node: ChildNode): boolean =>
    node.type === 'comment' ||
    (node.type === 'atrule' &&
        (ORDER_FREE_ROOT.has(node.name) || node.name === 'layer'))

/** Every declaration under a node is a custom property: adding it later cannot override another declaration. */
const onlyCustomProperties = (nodes: readonly ChildNode[]): boolean =>
    nodes.every((node) =>
        node.type === 'decl'
            ? node.prop.startsWith('--')
            : node.type === 'comment'
              ? true
              : node.type === 'rule' || node.type === 'atrule'
                ? onlyCustomProperties(childrenOf(node) ?? [])
                : false
    )

/**
 * A module's CSS as an additive delta of the foundation: both are builds of one entry by the same
 * Tailwind, the foundation with no candidates and the module with its own. The two trees are aligned node by node
 * (same identity, in order); what the module adds is shipped as copies of its containers holding only the additions,
 * to follow the foundation in the page. Moving an addition after later foundation nodes is allowed only where the
 * cascade cannot tell: past nodes of other cascade layers at the root, past registrations (`@property`, `@keyframes`),
 * or for custom properties. A foundation node the module's build changes or drops, or an addition that must precede a
 * foundation rule, is `NonAdditiveCss` (TX1905).
 */
export class CssDelta {
    readonly #parse: CssParse

    constructor(parse: CssParse) {
        this.#parse = parse
    }

    subtract(foundation: string, module: string): CssDeltaResult {
        const promotions: LayerPromotion[] = []
        const declared = new Set<string>()
        const added = this.#children(
            this.#parse(foundation).nodes,
            this.#parse(module).nodes,
            { root: true, promotions, declared }
        )
        if (added.length === 0) return { css: '', promotions }
        const root = this.#parse('')
        root.append(...added)
        root.first!.raws.before = ''
        return { css: `${root.toString().trimEnd()}\n`, promotions }
    }

    /**
     * The foundation with every promoted layer statement inserted before the node it precedes in the modules' builds,
     * each once.
     */
    promote(foundation: string, promotions: readonly LayerPromotion[]): string {
        if (promotions.length === 0) return foundation
        const root = this.#parse(foundation)
        const done = new Set<string>()
        for (const promotion of promotions) {
            if (done.has(promotion.layers)) continue
            done.add(promotion.layers)
            const before = root.nodes.find(
                (node) => identityOf(node) === promotion.before
            )
            const statement = this.#parse(`@layer ${promotion.layers};`).first!
            if (before) {
                statement.raws.before = before.raws.before ?? '\n'
                root.insertBefore(before, statement)
            } else root.append(statement)
        }
        return `${root.toString().trimEnd()}\n`
    }

    #children(
        foundation: readonly ChildNode[],
        module: readonly ChildNode[],
        scope: Scope
    ): ChildNode[] {
        const added: ChildNode[] = []
        let next = 0
        for (const node of module) {
            if (scope.root && isLayerStatement(node))
                for (const name of layerNames(node)) scope.declared.add(name)
            const identity = identityOf(node)
            const found = foundation.findIndex(
                (candidate, index) =>
                    index >= next && identityOf(candidate) === identity
            )
            if (found === -1) {
                const later = foundation.slice(next)
                if (scope.root && isLayerStatement(node) && later.length > 0)
                    scope.promotions.push({
                        layers: squash(node.params),
                        before: identityOf(later[0]!),
                    })
                else this.#movable(node, [node], later, scope)
                added.push(node.clone())
                continue
            }
            for (const skipped of foundation.slice(next, found))
                if (!isLayerStatement(skipped))
                    throw new NonAdditiveCss('removed', oneLine(skipped))
            const counterpart = foundation[found]!
            next = found + 1
            const addition = this.#matched(counterpart, node, scope)
            if (addition === null) continue
            this.#movable(
                node,
                childrenOf(addition) ?? [],
                foundation.slice(next),
                scope
            )
            added.push(addition)
        }
        for (const left of foundation.slice(next))
            if (!isLayerStatement(left))
                throw new NonAdditiveCss('removed', oneLine(left))
        return added
    }

    /** What the module adds inside a node both builds have: a copy of it holding only the additions, or `null`. */
    #matched(
        foundation: ChildNode,
        module: ChildNode,
        scope: Scope
    ): ChildNode | null {
        if (module.type === 'decl' && foundation.type === 'decl') {
            if (squash(module.value) !== squash(foundation.value))
                throw new NonAdditiveCss('changed', oneLine(foundation))
            return null
        }
        const moduleChildren = childrenOf(module)
        const foundationChildren = childrenOf(foundation)
        if (moduleChildren === null) {
            if (foundationChildren !== null && foundationChildren.length > 0)
                throw new NonAdditiveCss('removed', oneLine(foundation))
            return null
        }
        const additions = this.#children(
            foundationChildren ?? [],
            moduleChildren,
            {
                ...scope,
                root: false,
            }
        )
        if (additions.length === 0) return null
        const copy = (module as ChildNode & Container).clone() as ChildNode &
            Container
        copy.removeAll()
        copy.append(...additions)
        return copy
    }

    /**
     * Throws unless shipping `node` (whose shipped contents are `contents`) after the foundation's `later` nodes leaves
     * the cascade as the module's build has it.
     */
    #movable(
        node: ChildNode,
        contents: readonly ChildNode[],
        later: readonly ChildNode[],
        scope: Scope
    ): void {
        if (later.length === 0) return
        if (onlyCustomProperties(contents)) return
        if (scope.root) {
            if (node.type === 'comment') return
            if (node.type === 'atrule' && ORDER_FREE_ROOT.has(node.name)) return
            if (node.type === 'atrule' && node.name === 'layer') {
                const name = squash(node.params)
                // A layer first declared here would be declared last once moved: its order changes.
                if (
                    scope.declared.has(name) &&
                    !later.some((sibling) => referencesLayer(sibling, name))
                )
                    return
            } else if (later.every(isOrderFreeRoot)) return
        }
        throw new NonAdditiveCss('reordered', oneLine(node))
    }
}

interface Scope {
    readonly root: boolean
    readonly promotions: LayerPromotion[]
    /** Root layer names declared so far, in either build. */
    readonly declared: Set<string>
}
