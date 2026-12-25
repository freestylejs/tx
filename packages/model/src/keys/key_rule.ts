import { compareUtf8 } from '../text/utf8.ts'
import {
    isKeyName,
    propertyKeyName,
    TX_DIRECTION_GROUPS,
    TX_KEY_NAMES,
} from './properties.ts'
import { TX_SHORTHANDS } from './shorthands.ts'
import { keyLonghandFootprint, TX_KEY_WRITING_MODES } from './writing_modes.ts'

/**
 * The key rule (keys-and-merging §3.1): every class has exactly one key,
 * decided from the installed Tailwind's own declarations for it at its
 * target. The inputs (readers, certified defaults, value properties) come
 * from knowledge under the stable-key rule (architecture §4.3); this module only decides.
 */

export type AuthoringKey =
    | { readonly kind: 'key'; readonly key: string }
    | {
          readonly kind: 'utilities'
          /** A marker (step 1), or a class with no property (step 5). */
          readonly reason: 'marker' | 'no-property'
      }

/** One declaration at a class's target, as the key rule reads it. */
export interface KeyDeclaration {
    /**
     * The declared property, kebab or CSS-in-JS spelling, or a custom
     * property (`--*`).
     */
    readonly property: string
    /**
     * For a custom property: the native properties that read it at the
     * class's target, directly or through other helper variables (§3.3).
     * Empty or absent when nothing reads it.
     */
    readonly readers?: readonly string[]
}

export interface AuthoringKeyInput {
    /** The class without variants, important flag or negative sign. */
    readonly utility: string
    /**
     * The class's declarations at its target (§3.1 step 3), in the order of
     * its CSS, certified defaults excluded.
     */
    readonly declarations: readonly KeyDeclaration[]
    /**
     * The value properties of the class's root (§3.1 step 8): its own root
     * when it has a value, else the longest functional root its name
     * extends; empty when it has none.
     */
    readonly valueProperties: readonly string[]
    /** The key of the class without its modifier, when it has one. */
    readonly unmodified: AuthoringKey | null
}

/**
 * `group` and `peer`, optionally named (`group/item`), are no utilities: they
 * emit no CSS and mark an element for the `group-*` and `peer-*` variants of
 * other elements (§3.1 step 1). They are authored under `utilities`, at the
 * root of a style. A base class may carry the theme prefix (`tw:group`).
 */
export function isGroupPeerMarker(atom: string): boolean {
    return /^(?:[A-Za-z][\w-]*:)?(?:group|peer)(?:\/[A-Za-z0-9_-]+)?$/u.test(
        atom
    )
}

/**
 * The names a declaration counts as (§3.1 step 4): a custom property its
 * readers', a CSS property its own; names outside the key set count as
 * nothing.
 */
function declarationNames(declaration: KeyDeclaration): readonly string[] {
    if (!declaration.property.startsWith('--'))
        return (
            NATIVE_NAMES.get(propertyKeyName(declaration.property)) ?? NO_NAMES
        )
    const readers = declaration.readers
    if (readers === undefined || readers.length === 0) return NO_NAMES
    const known = READER_NAMES.get(readers)
    if (known !== undefined) return known
    const names = [...new Set(readers.map(propertyKeyName))]
        .sort(compareUtf8)
        .filter((name) => name !== 'utilities' && isKeyName(name))
    if (Object.isFrozen(readers)) {
        Object.freeze(names)
        READER_NAMES.set(readers, names)
    }
    return names
}

const NO_NAMES: readonly string[] = Object.freeze([])
const NATIVE_NAMES = new Map(
    TX_KEY_NAMES.filter((name) => name !== 'utilities').map((name) => [
        name,
        Object.freeze([name]),
    ])
)
const READER_NAMES = new WeakMap<readonly string[], readonly string[]>()

/**
 * The properties of a class (§3.1 step 4): the names of its declarations
 * at its target, in the order of its CSS, each once at its first position.
 */
export function keyProperties(
    declarations: readonly KeyDeclaration[]
): readonly string[] {
    const first = declarations[0]
    if (declarations.length === 1 && first !== undefined)
        return declarationNames(first)
    const properties: string[] = []
    for (const declaration of declarations)
        for (const name of declarationNames(declaration))
            if (!properties.includes(name)) properties.push(name)
    return properties
}

/**
 * The declarations that count as each property of a class (§3.1 step 8):
 * `property:value` in UTF-8 order, a helper variable under each of its
 * readers. Two classes declare a property alike when these are equal.
 */
export function propertyDeclarations(
    declarations: readonly (KeyDeclaration & { readonly value: string })[]
): ReadonlyMap<string, readonly string[]> {
    const byProperty = new Map<string, string[]>()
    for (const declaration of declarations)
        for (const name of declarationNames(declaration)) {
            const list = byProperty.get(name) ?? []
            list.push(`${declaration.property}:${declaration.value}`)
            byProperty.set(name, list)
        }
    for (const list of byProperty.values()) list.sort(compareUtf8)
    return byProperty
}

/**
 * The value properties of a utility root (§3.1 step 8), from its catalog
 * classes with a value: the properties two or more of them set, and that
 * every two of those declare differently. In UTF-8 order.
 */
export function rootValueProperties(
    classes: readonly ReadonlyMap<string, readonly string[]>[]
): readonly string[] {
    const declared = new Map<string, Set<string>>()
    const counts = new Map<string, number>()
    const alike = new Set<string>()
    for (const properties of classes)
        for (const [property, list] of properties) {
            const signature = list.join('\u0000')
            const seen = declared.get(property) ?? new Set<string>()
            if (seen.has(signature)) alike.add(property)
            seen.add(signature)
            declared.set(property, seen)
            counts.set(property, (counts.get(property) ?? 0) + 1)
        }
    return [...counts]
        .filter(([property, count]) => count >= 2 && !alike.has(property))
        .map(([property]) => property)
        .sort(compareUtf8)
}

/** Every longhand a property covers, over all writing modes. */
function allLonghands(property: string): ReadonlySet<string> {
    return new Set(
        TX_KEY_WRITING_MODES.flatMap((mode) =>
            keyLonghandFootprint(property, mode)
        )
    )
}

/** `shorthandsCovering`'s answers by property. */
const COVERING = new Map<string, readonly string[]>()

/**
 * The shorthand keys that cover every longhand of `property` in every writing mode, in step 7's order. Memoized: a
 * pure function of the name.
 */
function shorthandsCovering(property: string): readonly string[] {
    let covering = COVERING.get(property)
    if (covering === undefined) {
        covering = SHORTHAND_KEYS.filter(([shorthand]) =>
            coversEveryMode(property, shorthand)
        ).map(([shorthand]) => shorthand)
        COVERING.set(property, covering)
    }
    return covering
}

function coversEveryMode(property: string, shorthand: string): boolean {
    return TX_KEY_WRITING_MODES.every((mode) => {
        const outer = new Set(keyLonghandFootprint(shorthand, mode))
        return keyLonghandFootprint(property, mode).every((longhand) =>
            outer.has(longhand)
        )
    })
}

/** The shorthand keys step 7 chooses from, with their longhand counts. */
const SHORTHAND_KEYS: readonly (readonly [string, number])[] = [
    ...new Set(
        [...Object.keys(TX_SHORTHANDS), ...Object.keys(TX_DIRECTION_GROUPS)]
            .map((name) => propertyKeyName(name))
            .filter((name) => isKeyName(name))
    ),
]
    .map((name) => [name, allLonghands(name).size] as const)
    .filter(([, count]) => count > 1)
    .sort(
        ([left, leftCount], [right, rightCount]) =>
            leftCount - rightCount || compareUtf8(left, right)
    )

/**
 * The key of a class (keys-and-merging §3.1), from the installed
 * Tailwind's declarations for it at its target.
 */
export function authoringKey(
    input: AuthoringKeyInput,
    knownProperties?: readonly string[]
): AuthoringKey {
    // 1. Markers.
    if (isGroupPeerMarker(input.utility))
        return { kind: 'utilities', reason: 'marker' }
    // 2. A modifier stays in its class.
    if (input.unmodified !== null) return input.unmodified
    // 3–4. The properties at the target.
    const properties = knownProperties ?? keyProperties(input.declarations)
    // 5. None.
    if (properties.length === 0)
        return { kind: 'utilities', reason: 'no-property' }
    // 6. One.
    if (properties.length === 1) return { kind: 'key', key: properties[0]! }
    // 7. One shorthand: the one with the fewest longhands. Only one covering the first property can cover them all.
    for (const shorthand of shorthandsCovering(properties[0]!))
        if (
            properties.every((property) =>
                shorthandsCovering(property).includes(shorthand)
            )
        )
            return { kind: 'key', key: shorthand }
    // 8. The lead property.
    const lead =
        properties.find((property) =>
            input.valueProperties.includes(property)
        ) ?? properties[0]!
    return { kind: 'key', key: lead }
}

/** The name a key is written under in source: the key or `utilities`. */
export function authoringKeyName(key: AuthoringKey): string {
    return key.kind === 'key' ? key.key : 'utilities'
}

/**
 * The merge key of an assignment before path qualification (§4.7): the key,
 * or, under `utilities`, `utilities.` and the assignment's classes (without
 * variants) in UTF-8 order, joined by a space.
 */
export function assignmentKey(
    key: AuthoringKey,
    atoms: readonly string[]
): string {
    return key.kind === 'key'
        ? key.key
        : `utilities.${[...atoms].sort(compareUtf8).join(' ')}`
}

// ------------------------------------------------------------------------ cells
