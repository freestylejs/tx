/**
 * Facts of a class: per target, the properties it sets, the helper variables it writes and the variables
 * it reads, the at-rule chains it sits under, and its `!important` properties, each in first-seen order. They are
 * computed from evidence entries; `cssClassFacts` computes the same from a class's printed CSS.
 */
import {
    classSelector,
    type CssNode,
    flattenClassAst,
    nestSelector,
} from './class_ast.ts'
import { parseCss } from './css_tree.ts'
import type { AstEntry, PropertyRegistration } from '@tailwind-x/model'

export interface TargetFacts {
    /** The target, `&` for the class's own selector. */
    readonly target: string
    readonly properties: readonly string[]
    readonly writes: readonly string[]
    readonly reads: readonly string[]
    readonly conditions: readonly string[]
    readonly important: readonly string[]
}

export interface ClassFacts {
    readonly targets: readonly TargetFacts[]
    readonly properties: readonly string[]
}

const VAR_READ = /var\(\s*(--[^\s,)]+)/gu

class TargetBuilder {
    readonly target: string
    readonly properties: string[] = []
    readonly writes: string[] = []
    readonly reads: string[] = []
    readonly conditions: string[] = []
    readonly important: string[] = []

    constructor(target: string) {
        this.target = target
    }
}

const addOnce = (list: string[], item: string): void => {
    if (!list.includes(item)) list.push(item)
}

export function entryFacts(
    entries: readonly AstEntry[],
    properties: readonly PropertyRegistration[]
): ClassFacts {
    const targets = new Map<string, TargetBuilder>()
    for (const entry of entries)
        for (const declaration of entry.declarations) {
            let target = entry.topSelector ?? '&'
            const conditions: string[] = []
            for (const step of declaration.path) {
                if (step.startsWith('@')) conditions.push(step)
                else target = nestSelector(target, step)
            }
            let builder = targets.get(target)
            if (builder === undefined) {
                builder = new TargetBuilder(target)
                targets.set(target, builder)
            }
            const property = declaration.property
            addOnce(
                property.startsWith('--') ? builder.writes : builder.properties,
                property
            )
            for (const match of declaration.value.matchAll(VAR_READ))
                addOnce(builder.reads, match[1] ?? '')
            addOnce(builder.conditions, conditions.join(' / '))
            if (declaration.important) addOnce(builder.important, property)
        }
    return {
        targets: [...targets.values()].map((builder) => ({
            target: builder.target,
            properties: builder.properties,
            writes: builder.writes,
            reads: builder.reads,
            conditions: builder.conditions,
            important: builder.important,
        })),
        properties: properties.map((property) => property.name),
    }
}

export interface CssClassFacts {
    readonly facts: ClassFacts
    /** The printed CSS flattened as the AST is, for a declaration-by-declaration comparison. */
    readonly entries: readonly AstEntry[]
    /** Root nodes of the printed CSS that are neither the class nor an `@property` (`@layer properties` polyfills…). */
    readonly extraRoots: readonly string[]
}

/** The facts of a class from its printed CSS, with the class's own selector written `&`. */
export function cssClassFacts(name: string, css: string): CssClassFacts {
    const own = classSelector(name)
    const ownPattern = new RegExp(`${escapeRegExp(own)}(?![\\w\\-\\\\])`, 'gu')
    const classNodes: CssNode[] = []
    const registrations: CssNode[] = []
    const extraRoots: string[] = []
    for (const node of parseCss(css)) {
        if (node.kind === 'at-rule' && node.name === '@property')
            registrations.push(node)
        else if (mentions(node, own))
            classNodes.push(relativize(node, ownPattern))
        else
            extraRoots.push(
                node.kind === 'rule'
                    ? (node.selector ?? '')
                    : `${node.name} ${node.params}`
            )
    }
    const flat = flattenClassAst(classNodes, '&', name)
    const registered = flattenClassAst(
        [
            {
                kind: 'rule',
                selector: '&',
                nodes: [{ kind: 'at-root', nodes: registrations }],
            },
        ],
        '&',
        name
    )
    return {
        facts: entryFacts(flat.entries, registered.properties),
        entries: flat.entries,
        extraRoots,
    }
}

function mentions(node: CssNode, own: string): boolean {
    if (node.kind === 'rule') return (node.selector ?? '').includes(own)
    return (node.nodes ?? []).some((child) => mentions(child, own))
}

/** The node with every occurrence of the class's own selector in its selectors written `&`. */
function relativize(node: CssNode, ownPattern: RegExp): CssNode {
    return {
        ...node,
        ...(node.selector === undefined
            ? {}
            : { selector: node.selector.replace(ownPattern, '&') }),
        ...(node.nodes === undefined
            ? {}
            : {
                  nodes: node.nodes.map((child) =>
                      relativize(child, ownPattern)
                  ),
              }),
    }
}

export function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/** Every declaration of `entries` in order, with its resolved target and conditions: the strictest comparison. */
export function declarationList(entries: readonly AstEntry[]): string[] {
    const list: string[] = []
    for (const entry of entries)
        for (const declaration of entry.declarations) {
            let target = entry.topSelector ?? '&'
            const conditions: string[] = []
            for (const step of declaration.path) {
                if (step.startsWith('@')) conditions.push(step)
                else target = nestSelector(target, step)
            }
            list.push(
                `${target} | ${conditions.join(' / ')} | ${declaration.property}: ${declaration.value}${declaration.important ? ' !important' : ''}`
            )
        }
    return list
}
