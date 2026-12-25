/**
 * The doc block of a style key (architecture §5): the same lines for every key, each derived from the state's catalogue
 * summary, the key model and the vendored mdn-data facts, in a total order so the declarations are byte-stable (I11).
 * At most `KEY_DOC_LINES` lines and `KEY_DOC_BYTES` bytes, `@see` included:
 *
 * 1. the CSS property, and "Experimental (MDN)" or "Obsolete (MDN)" when the pinned mdn-data says so;
 * 2. its classes by group (`keyClassGroups`): roots, static classes, then the groups that also set other properties;
 * 3. an example class and the declarations Tailwind writes for it, naming the other element it styles if it does;
 * 4. what else it accepts: tokens, arbitrary values and variables, its arbitrary property, `tx.css.variable` `.ref`
 *    and `tx.member`;
 * 5. the related keys with classes: its shorthand, its longhands, and the keys whose classes also set it;
 * 6. `@see` the property's MDN page.
 *
 * The merge rules are the style type's primer (`GeneratedStyleProperties`), not repeated per key.
 */
import {
    compareUtf8,
    cssInJsName,
    type KeyClassGroup,
    keyArbitraryProperties,
    longhandKeys,
    type MdnStatus,
    mdnPropertyDocs,
    TX_DIRECTION_GROUPS,
} from '@tailwind-x/model'
import type { Catalogue } from './catalogue.ts'
import { code, docBlock } from './text.ts'

/** At most this many lines of text, the `@see` line included. */
export const KEY_DOC_LINES = 7
/** At most this many bytes per block, comment markers included. */
export const KEY_DOC_BYTES = 480

const SHOWN_GROUPS = 3
const SHOWN_RELATED = 3
const SHOWN_OTHERS = 2

/** `a`, `b`, `c` and N more: at most `shown` items. */
function listed(items: readonly string[], shown = SHOWN_RELATED): string {
    const rest = items.length - shown
    return `${items.slice(0, shown).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`
}
/** The longest example CSS text, and the shortest a cut one keeps. */
const EXAMPLE_TEXT = 110
const MIN_EXAMPLE = 24
/** ` * ` and the newline a line adds to a doc block. */
const LINE_FRAME = 4

/** What a key accepts beside its classes, as the catalogue renderer types it. */
export interface KeyAccepts {
    /** The key has functional utilities: `<root>-[…]` and `<root>-(--…)` land in it. */
    readonly functional: boolean
    /** Arbitrary literals are typed (`strict.disableArbitraryLiteral` off). */
    readonly arbitrary: boolean
    /** The token groups whose tokens the key takes, in UTF-8 order. */
    readonly tokenGroups: readonly string[]
    /** `tx.css.variable` accepts the key. */
    readonly variable: boolean
}

export class KeyDocs {
    readonly #catalogue: Catalogue
    /** For each key, the groups of other keys whose classes also set it. */
    readonly #setBy = new Map<string, { key: string; label: string }[]>()
    /** For each longhand key, the shorthand keys that cover it. */
    readonly #shorthands = new Map<string, string[]>()

    /** `keys`: every style key, in UTF-8 order. */
    constructor(catalogue: Catalogue, keys: readonly string[]) {
        this.#catalogue = catalogue
        for (const key of keys) {
            for (const group of catalogue.groupsOf(key))
                for (const other of group.others) {
                    const list = this.#setBy.get(other) ?? []
                    list.push({ key, label: group.label })
                    this.#setBy.set(other, list)
                }
            for (const longhand of longhandKeys(key)) {
                const list = this.#shorthands.get(longhand) ?? []
                list.push(key)
                this.#shorthands.set(longhand, list)
            }
        }
    }

    /** The key's doc block (`KEY_DOC_LINES`, `KEY_DOC_BYTES`). */
    render(key: string, accepts: KeyAccepts): string {
        const property = leadProperty(key)
        const groups = this.#catalogue.groupsOf(key)
        const docs = property === null ? null : mdnPropertyDocs(property)
        const before = [
            identity(key, property, docs?.status ?? null),
            classesLine(groups, this.#catalogue.classesOf(key).length),
        ]
        const after = [
            acceptsLine(key, property, groups, accepts),
            this.#related(key),
            ...(docs?.url ? [`@see ${docs.url}`] : []),
        ].filter((line): line is string => line !== null)
        // The example takes what the other lines leave of the budget, its CSS cut at a character with `…`.
        const left =
            KEY_DOC_BYTES - Buffer.byteLength(docBlock([...before, ...after]))
        const example = this.#example(key, left - LINE_FRAME)
        return docBlock([
            ...before,
            ...(example === null ? [] : [example]),
            ...after,
        ])
    }

    /** The example line within `bytes`, or `null` when the key has none or it does not fit. */
    #example(key: string, bytes: number): string | null {
        const example = this.#catalogue.exampleOf(key)
        if (example === undefined || example.declarations.length === 0)
            return null
        const line = (css: string) =>
            `Example: ${code(example.name)} writes ${code(css)}${example.target === undefined ? '' : ` at ${code(example.target)}`}.`
        const css = example.declarations.join('; ')
        const room = Math.min(EXAMPLE_TEXT, bytes - Buffer.byteLength(line('')))
        if (Buffer.byteLength(css) <= room) return line(css)
        // A cut CSS text keeps at least one declaration's worth of text.
        const cut = [...css]
        let text = ''
        for (const character of cut) {
            if (Buffer.byteLength(`${text}${character}…`) > room) break
            text += character
        }
        return text.length < MIN_EXAMPLE ? null : line(`${text}…`)
    }

    #related(key: string): string | null {
        const hasClasses = (other: string) =>
            this.#catalogue.classesOf(other).length > 0
        const clauses: string[] = []
        const shorthands = (this.#shorthands.get(key) ?? []).filter(hasClasses)
        if (shorthands.length > 0)
            clauses.push(`shorthand ${listed(shorthands.map(code))}`)
        const longhands = longhandKeys(key).filter(hasClasses)
        if (longhands.length > 0)
            clauses.push(`longhands ${listed(longhands.map(code))}`)
        const setBy = new Map<string, string[]>()
        for (const { key: other, label } of this.#setBy.get(key) ?? [])
            setBy.set(other, [...(setBy.get(other) ?? []), label])
        if (setBy.size > 0)
            clauses.push(
                `also set by ${listed(
                    [...setBy]
                        .sort(([left], [right]) => compareUtf8(left, right))
                        .map(
                            ([other, labels]) =>
                                `${listed(labels.map(code), SHOWN_OTHERS)} (under ${code(other)})`
                        ),
                    SHOWN_OTHERS
                )}`
            )
        return clauses.length === 0 ? null : `Related: ${clauses.join('; ')}.`
    }
}

/** The property a key is named after (`padding`, `-webkit-font-smoothing`), or its first one, or `null` (`utilities`). */
function leadProperty(key: string): string | null {
    const properties = keyArbitraryProperties(key)
    return (
        properties.find((property) => cssInJsName(property) === key) ??
        properties[0] ??
        null
    )
}

function identity(
    key: string,
    property: string | null,
    status: MdnStatus | null
): string {
    const mark =
        status === 'experimental'
            ? ' Experimental (MDN).'
            : status === 'obsolete'
              ? ' Obsolete (MDN).'
              : ''
    if (property === null) return `${code(key)}.${mark}`
    const others = keyArbitraryProperties(key).filter(
        (other) => other !== property
    )
    const shown = others.slice(0, 2).map(code)
    const under =
        others.length === 0
            ? ''
            : `, and ${shown.join(', ')}${others.length > 2 ? ` and ${others.length - 2} more` : ''} under this key`
    return `${code(key)}: the CSS property ${code(property)}${under}.${mark}`
}

function groupText(group: KeyClassGroup): string {
    if (group.others.length === 0) return code(group.label)
    const others = group.others.slice(0, SHOWN_OTHERS).map(code).join(', ')
    const more = group.others.length > SHOWN_OTHERS ? ', …' : ''
    return `${code(group.label)} (also sets ${others}${more})`
}

function classesLine(groups: readonly KeyClassGroup[], count: number): string {
    if (groups.length === 0)
        return 'No class of this Tailwind install is under this key.'
    const shown = groups.slice(0, SHOWN_GROUPS)
    const own = shown.filter((group) => group.others.length === 0)
    const also = shown.filter((group) => group.others.length > 0)
    const parts = [
        ...(own.length > 0 ? [own.map(groupText).join(', ')] : []),
        ...(also.length > 0
            ? [
                  `${own.length > 0 ? 'also here: ' : ''}${also.map(groupText).join(', ')}`,
              ]
            : []),
    ]
    const rest = groups.length - shown.length
    return `${count} ${count === 1 ? 'class' : 'classes'}: ${parts.join('; ')}${rest > 0 ? ` (+${rest} more)` : ''}.`
}

function acceptsLine(
    key: string,
    property: string | null,
    groups: readonly KeyClassGroup[],
    accepts: KeyAccepts
): string | null {
    const parts: string[] = []
    if (accepts.tokenGroups.length > 0)
        parts.push(`${accepts.tokenGroups.map(code).join(', ')} tokens`)
    // The first root of the element itself, not a negative one: `text-*`, never `placeholder-*` or `-tracking-*`.
    const root = groups
        .find(
            (group) =>
                group.label.endsWith('-*') && !group.foreign && !group.negative
        )
        ?.label.slice(0, -2)
    if (accepts.arbitrary && accepts.functional && root !== undefined)
        parts.push(code(`${root}-[…]`), code(`${root}-(--…)`))
    if (accepts.arbitrary && property !== null)
        parts.push(code(`[${property}:…]`))
    if (accepts.variable) parts.push('`tx.css.variable` `.ref`')
    const directions = (TX_DIRECTION_GROUPS[key] ?? []).filter(
        (direction) => direction !== key
    )
    if (
        directions.length > 0 &&
        (accepts.variable || accepts.tokenGroups.length > 0)
    )
        parts.push(code(`tx.member(${JSON.stringify(directions[0]!)}, …)`))
    return parts.length === 0 ? null : `Also takes ${parts.join(', ')}.`
}
