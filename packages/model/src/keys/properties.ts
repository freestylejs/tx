import { compareUtf8 } from '../text/utf8.ts'
import { TX_CSS_PROPERTIES } from './css_properties.ts'

/**
 * Property names and the key set (keys-and-merging §3.2, §3.3, §3.5): the
 * CSS-in-JS spelling of a declared property, the vendor rule, the direction
 * groups, and the fixed key set. Every table here is listed by property
 * name; no table names a class.
 */

const BOX_SIDES = [
    'Top',
    'Right',
    'Bottom',
    'Left',
    'Inline',
    'Block',
    'InlineStart',
    'InlineEnd',
    'BlockStart',
    'BlockEnd',
] as const

const sided = (stem: string, suffix = ''): readonly string[] => [
    `${stem}${suffix}`,
    ...BOX_SIDES.map((side) => `${stem}${side}${suffix}`),
]

/**
 * Direction groups (keys-and-merging §3.2): one key for a property and its
 * sides, axes, corners or edges. The class carries the direction.
 */
export const TX_DIRECTION_GROUPS: Readonly<Record<string, readonly string[]>> =
    {
        padding: sided('padding'),
        margin: sided('margin'),
        scrollMargin: sided('scrollMargin'),
        scrollPadding: sided('scrollPadding'),
        inset: [
            'inset',
            'top',
            'right',
            'bottom',
            'left',
            'insetInline',
            'insetBlock',
            'insetInlineStart',
            'insetInlineEnd',
            'insetBlockStart',
            'insetBlockEnd',
        ],
        gap: ['gap', 'rowGap', 'columnGap'],
        borderRadius: [
            'borderRadius',
            'borderTopLeftRadius',
            'borderTopRightRadius',
            'borderBottomRightRadius',
            'borderBottomLeftRadius',
            'borderStartStartRadius',
            'borderStartEndRadius',
            'borderEndStartRadius',
            'borderEndEndRadius',
        ],
        borderWidth: sided('border', 'Width'),
        borderStyle: sided('border', 'Style'),
        borderColor: sided('border', 'Color'),
        border: sided('border'),
        overflow: [
            'overflow',
            'overflowX',
            'overflowY',
            'overflowInline',
            'overflowBlock',
        ],
        overscrollBehavior: [
            'overscrollBehavior',
            'overscrollBehaviorX',
            'overscrollBehaviorY',
            'overscrollBehaviorInline',
            'overscrollBehaviorBlock',
        ],
        backgroundPosition: [
            'backgroundPosition',
            'backgroundPositionX',
            'backgroundPositionY',
        ],
        gridColumn: ['gridColumn', 'gridColumnStart', 'gridColumnEnd'],
        gridRow: ['gridRow', 'gridRowStart', 'gridRowEnd'],
    }

const DIRECTION_GROUP_OF = new Map<string, string>()
for (const [key, members] of Object.entries(TX_DIRECTION_GROUPS))
    for (const member of members) DIRECTION_GROUP_OF.set(member, key)

/** The direction group of a property, or null. */
export function directionGroupOf(property: string): string | null {
    return DIRECTION_GROUP_OF.get(property) ?? null
}

/**
 * The one twin (keys-and-merging §3.3, §3.5): `font-width`, the name MDN
 * gives `font-stretch`, is `fontStretch`, the name Tailwind and browsers use.
 */
export const PROPERTY_TWINS: Readonly<Record<string, string>> = {
    fontWidth: 'fontStretch',
}

const camelCase = (property: string): string =>
    property.replace(/-([a-z])/gu, (_match, letter: string) =>
        letter.toUpperCase()
    )

const VENDOR_PREFIX = /^-(webkit|moz|ms|o)-/u

/**
 * A kebab-case CSS property in CSS-in-JS spelling: `padding-top` →
 * `paddingTop`, `-webkit-font-smoothing` → `WebkitFontSmoothing`,
 * `-ms-overflow-style` → `msOverflowStyle`. A custom property is returned as
 * written.
 */
export function cssInJsName(property: string): string {
    if (property.startsWith('--')) return property
    const vendor = VENDOR_PREFIX.exec(property)
    if (vendor?.[1] === 'ms') return camelCase(property.slice(1))
    return camelCase(property)
}

/** The spec property table (§3.5) in CSS-in-JS spelling. */
const CSS_PROPERTY_NAMES: ReadonlySet<string> = new Set(
    TX_CSS_PROPERTIES.map(cssInJsName)
)

/** A CSS-in-JS vendor spelling and its unprefixed name (`WebkitLineClamp` → `lineClamp`). */
const CSS_IN_JS_VENDOR = /^(?:Webkit|Moz|O|ms)([A-Z].*)$/u

/** `canonicalProperty`'s answers by the property as declared. */
const CANONICAL = new Map<string, string>()

/**
 * The canonical CSS-in-JS name of a declared property (§3.1 step 4, §3.3):
 * a vendor-prefixed property takes its standard name when the spec property
 * table has it (`-webkit-line-clamp` → `lineClamp`), otherwise keeps its
 * prefix (`-webkit-font-smoothing` → `WebkitFontSmoothing`); `font-width` is
 * `fontStretch`. Accepts kebab or CSS-in-JS spelling; custom properties are
 * returned as written. Memoized: a pure function of one string.
 */
export function canonicalProperty(property: string): string {
    if (property.startsWith('--')) return property
    let name = CANONICAL.get(property)
    if (name === undefined) {
        name = canonicalOf(property)
        CANONICAL.set(property, name)
    }
    return name
}

function canonicalOf(property: string): string {
    let name: string
    const vendor = VENDOR_PREFIX.exec(property)
    if (vendor) {
        const unprefixed = camelCase(property.slice(vendor[0].length))
        name = CSS_PROPERTY_NAMES.has(unprefixed)
            ? unprefixed
            : cssInJsName(property)
    } else {
        const camel = property.includes('-') ? camelCase(property) : property
        const prefixed = CSS_IN_JS_VENDOR.exec(camel)
        const unprefixed = prefixed
            ? `${prefixed[1]![0]!.toLowerCase()}${prefixed[1]!.slice(1)}`
            : null
        name =
            unprefixed !== null && CSS_PROPERTY_NAMES.has(unprefixed)
                ? unprefixed
                : camel
    }
    return PROPERTY_TWINS[name] ?? name
}

/**
 * The name of one declared property (§3.1 step 4): its canonical name,
 * folded into its direction group.
 */
export function propertyKeyName(property: string): string {
    const canonical = canonicalProperty(property)
    return directionGroupOf(canonical) ?? canonical
}

// ------------------------------------------------------------------ shorthands

const KEY_NAMES: ReadonlySet<string> = new Set([
    'utilities',
    ...TX_CSS_PROPERTIES.map((property) => propertyKeyName(property)),
])

/**
 * The key set (keys-and-merging §3.5), the same on every install: the
 * step-4 name of every property of the spec property table, and
 * `utilities`. A directional property is never a key.
 */
export const TX_KEY_NAMES: readonly string[] = Object.freeze(
    [...KEY_NAMES].sort(compareUtf8)
)

/** Whether a name is in the key set (§3.5); any other name is TX1209. */
export function isKeyName(name: string): boolean {
    return KEY_NAMES.has(name)
}

const ARBITRARY_PROPERTIES = new Map<string, string[]>()
for (const property of TX_CSS_PROPERTIES) {
    const key = propertyKeyName(property)
    const list = ARBITRARY_PROPERTIES.get(key) ?? []
    list.push(property)
    ARBITRARY_PROPERTIES.set(key, list)
}
for (const list of ARBITRARY_PROPERTIES.values()) list.sort(compareUtf8)

/**
 * The property spellings an arbitrary property class (`[name:value]`) may
 * use under a key, in kebab case and UTF-8 order: every table property whose
 * step-4 name is the key (`padding-top` under `padding`, `font-width` under
 * `fontStretch`). `utilities` has none. The compiler and typegen read this
 * one function.
 */
export function keyArbitraryProperties(key: string): readonly string[] {
    return ARBITRARY_PROPERTIES.get(key) ?? []
}

// ----------------------------------------------------------------- the key rule
