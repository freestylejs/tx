import {
    type CatalogueSummary,
    type SummaryClass,
    summaryClassProperties,
} from '../host/summary.ts'
import { classDeclarations } from '../knowledge/declarations.ts'
import type { CatalogueClass } from '../knowledge/evidence.ts'
import { compareUtf8, sortedUniqueUtf8 } from '../text/utf8.ts'
import { TX_SHORTHANDS } from './shorthands.ts'
import { propertyKeyName } from './properties.ts'

/**
 * A key's classes in groups, as its generated doc and the summary's example read them: one group per functional root
 * of the key's classes (`w-*`), and one per static class (`container`). A total order, from the summary alone.
 */
export interface KeyClassGroup {
    /** `w-*` for a root (with the theme prefix, `tw:w-*`), the class itself for a static class. */
    readonly label: string
    /** The group's classes in UTF-8 order. */
    readonly classes: readonly string[]
    /**
     * The properties a class of the group sets beside the key and the key's longhands, in UTF-8 order: `height` for
     * `size-*` under `width`. Empty when the group sets only the key's properties.
     */
    readonly others: readonly string[]
    /** A class of the group styles another element (`placeholder-*` under `color`, `divide-x-*` under `borderWidth`). */
    readonly foreign: boolean
    /** The group is a negative root's (`-tracking-*`). */
    readonly negative: boolean
}

/**
 * The keys a shorthand key's longhands are, in the shorthand's own order (`TX_SHORTHANDS`, CSS's): `transition` →
 * `transitionProperty`, `transitionDuration`, …; `flex` → `flexGrow`, `flexShrink`, `flexBasis`.
 */
export function longhandKeys(key: string): readonly string[] {
    return [...new Set((TX_SHORTHANDS[key] ?? []).map(propertyKeyName))].filter(
        (longhand) => longhand !== key
    )
}

/** The group a key's example and its arbitrary-value root come from: the first that styles the element and is not a negative root's. */
export function leadGroup(
    groups: readonly KeyClassGroup[]
): KeyClassGroup | undefined {
    return groups.find((group) => !group.foreign && !group.negative)
}

interface Building {
    readonly label: string
    readonly root: boolean
    readonly negative: boolean
    readonly classes: string[]
    readonly others: Set<string>
    foreign: boolean
}

/**
 * Every key's class groups (`KeyClassGroup`), each key's in its doc order. The groups that style the element come
 * before those that style another element (`text-*` before `placeholder-*`); within each, the roots whose classes set
 * only the key's properties, by class count largest first, ties in UTF-8 order; then such static classes in UTF-8
 * order; then the roots and static classes that also set other properties, by class count largest first, ties in
 * UTF-8 order. A negative root comes right after its positive twin (`tracking-*`, `-tracking-*`). A class
 * is under the longest functional root its name (theme prefix aside) is or extends at a dash, negative roots included
 * (`-z-*`), when a functional class of the key has that root: `w-4` puts the static `w-auto` under `w-*`, while the
 * static `inline-block` stays a group of its own under `display` (no functional `inline-*` class is a `display`
 * class). `utilities` has no groups.
 */
export function keyClassGroups(
    summary: Pick<
        CatalogueSummary,
        'classes' | 'namespaces' | 'prefix' | 'propertyLists'
    >,
    knownRootOf?: (entry: SummaryClass) => string | null
): ReadonlyMap<string, readonly KeyClassGroup[]> {
    const roots = new Set(summary.namespaces.map((entry) => entry.root))
    const lead = summary.prefix === null ? '' : `${summary.prefix}:`
    const placed: { key: string; root: string | null; entry: SummaryClass }[] =
        []
    // The roots of each key's functional classes.
    const functional = new Map<string, Set<string>>()
    for (const entry of summary.classes) {
        const key = entry.key
        if (key === null || key === 'utilities') continue
        const root =
            knownRootOf === undefined
                ? rootOf(
                      entry.name.startsWith(lead)
                          ? entry.name.slice(lead.length)
                          : entry.name,
                      roots
                  )
                : knownRootOf(entry)
        placed.push({ key, root, entry })
        if (root !== null && entry.static !== true) {
            const list = functional.get(key) ?? new Set()
            list.add(root)
            functional.set(key, list)
        }
    }
    const byKey = new Map<string, Map<string, Building>>()
    const ownByKey = new Map<string, ReadonlySet<string>>()
    for (const { key, root: named, entry } of placed) {
        const root =
            named !== null && functional.get(key)?.has(named) === true
                ? named
                : null
        const label = root === null ? entry.name : `${lead}${root}-*`
        let groups = byKey.get(key)
        if (!groups) byKey.set(key, (groups = new Map()))
        let group = groups.get(label)
        if (!group)
            groups.set(
                label,
                (group = {
                    label,
                    root: root !== null,
                    negative: root?.startsWith('-') === true,
                    classes: [],
                    others: new Set(),
                    foreign: false,
                })
            )
        group.classes.push(entry.name)
        if (entry.target !== undefined) group.foreign = true
        // Without a property-list index the class only sets its own key.
        if (entry.properties !== undefined) {
            let own = ownByKey.get(key)
            if (own === undefined)
                ownByKey.set(key, (own = new Set([key, ...longhandKeys(key)])))
            for (const property of summaryClassProperties(summary, entry))
                if (!own.has(property)) group.others.add(property)
        }
    }
    return new Map(
        [...byKey]
            .sort(([left], [right]) => compareUtf8(left, right))
            .map(([key, groups]) => [key, ordered([...groups.values()])])
    )
}

/** The longest functional root `name` is or extends at a dash, or `null`. */
function rootOf(name: string, roots: ReadonlySet<string>): string | null {
    let index = name.length
    while (index > 0) {
        const root = name.slice(0, index)
        if (roots.has(root)) return root
        index = name.lastIndexOf('-', index - 1)
    }
    return null
}

function ordered(groups: readonly Building[]): readonly KeyClassGroup[] {
    const byLabel = new Map(groups.map((group) => [group.label, group]))
    // A negative root sorts as its positive twin, right after it (`-z-*` → `z-*`).
    const twinOf = (group: Building): Building =>
        (group.negative
            ? byLabel.get(group.label.replace(/^(.*?:)?-/u, '$1'))
            : undefined) ?? group
    const rank = (group: Building) =>
        group.others.size > 0 ? 2 : group.root ? 0 : 1
    const place = (left: Building, right: Building) =>
        Number(left.foreign) - Number(right.foreign) ||
        rank(left) - rank(right) ||
        (rank(left) === 1 ? 0 : right.classes.length - left.classes.length) ||
        compareUtf8(left.label, right.label)
    return [...groups]
        .sort((left, right) => {
            const leftTwin = twinOf(left)
            const rightTwin = twinOf(right)
            if (leftTwin !== rightTwin) return place(leftTwin, rightTwin)
            return Number(left !== leftTwin) - Number(right !== rightTwin)
        })
        .map((group) => ({
            label: group.label,
            classes: sortedUniqueUtf8(group.classes),
            others: [...group.others].sort(compareUtf8),
            foreign: group.foreign,
            negative: group.negative,
        }))
}

/**
 * What an example class writes (`KeyExample`): its declarations, custom properties aside, each `property: value` once,
 * in the order of its CSS; on its element, or, when it writes none there, at the first other target it writes
 * (`placeholder-red-500` at `&::placeholder`), which is then named.
 */
export function exampleCss(evidence: CatalogueClass): {
    readonly declarations: string[]
    readonly target?: string
} {
    const declarations = classDeclarations(evidence).filter(
        (declaration) => !declaration.property.startsWith('--')
    )
    const own = declarations.find((declaration) => !declaration.foreign)
    const at = own ?? declarations[0]
    const written: string[] = []
    for (const declaration of declarations) {
        if (declaration.target !== at?.target) continue
        const text = `${declaration.property}: ${declaration.value}${declaration.important ? ' !important' : ''}`
        if (!written.includes(text)) written.push(text)
    }
    return own === undefined && at !== undefined
        ? { declarations: written, target: at.target }
        : { declarations: written }
}
