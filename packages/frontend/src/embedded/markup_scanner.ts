/**
 * Lexical scanning of a single-file component's markup: element bodies, `{…}` expressions, and the places a `tx`
 * binding is used. No framework parser: only what finding script regions and guarding the rest needs.
 */

import { closingBrace } from './expression_lexer.ts'
export { closingBrace } from './expression_lexer.ts'

/** A half-open UTF-16 range of the file. */
export interface TextRegion {
    readonly start: number
    readonly end: number
}

/** One element of `tag`: its whole range (opening tag to closing tag), its attributes and its body. */
export interface TagMatch {
    readonly whole: TextRegion
    readonly body: TextRegion
    readonly attributes: string
}

/** Raw elements own their body; its braces do not belong to the surrounding markup grammar. */
export interface RawTag extends TagMatch {
    readonly name: 'script' | 'style'
}

/** Static script types other than JavaScript/module (JSON-LD, import maps, templates) are data, not programs. */
export function executableScript(tag: RawTag): boolean {
    if (tag.name !== 'script' || attributeOf(tag.attributes, 'src') !== null)
        return false
    const type = attributeOf(tag.attributes, 'type')
    if (typeof type !== 'string' || type.startsWith('{')) return true
    const mime = type.split(';')[0]?.trim().toLowerCase()
    return (
        !mime ||
        mime === 'module' ||
        /^(?:application|text)\/(?:x-)?(?:java|ecma)script(?:1\.[0-5])?$/u.test(
            mime
        ) ||
        /^(?:text\/jscript|text\/livescript)$/u.test(mime)
    )
}

const TAG_OPEN = /<(\/?)([a-z][\w:.-]*)\b/iuy
const JSX_FRAGMENT = /<(\/?)>/uy

/** The end of an HTML comment, or null when none starts here. */
export function htmlCommentEnd(text: string, index: number): number | null {
    if (!text.startsWith('<!--', index)) return null
    const end = text.indexOf('-->', index + 4)
    return end === -1 ? text.length : end + 3
}

/** An opening tag's end, respecting quotes and collecting its embedded expressions when requested. */
function tagEnd(
    text: string,
    start: number,
    expressions?: TextRegion[],
    braceAttributes = true,
    quotedBraces = true,
    svelte = false
): number | null {
    let quote: string | null = null
    for (let index = start; index < text.length; index += 1) {
        const character = text[index]
        if (
            braceAttributes &&
            character === '{' &&
            (quote === null || quotedBraces)
        ) {
            const end = markupBraceEnd(text, index, svelte)
            if (end !== null) {
                expressions?.push({ start: index + 1, end })
                index = end
                continue
            }
        }
        if (quote !== null) {
            if (character === quote) quote = null
        } else if (character === '"' || character === "'") quote = character
        else if (character === '>') return index
    }
    return null
}

/** The value of `name="…"` (or `'…'`, or bare) in an opening tag's attributes, `true` when it is written bare, else `null`. */
export function attributeOf(
    attributes: string,
    name: string
): string | true | null {
    // Walk attributes rather than matching names inside other attributes' values.
    const token = /\s*([^\s=/'"{}]+)\s*(=\s*)?/uy
    let at = 0
    while (at < attributes.length) {
        if (/\s/u.test(attributes[at] ?? '')) {
            at++
            continue
        }
        if (attributes[at] === '{') {
            const end = closingBrace(attributes, at)
            if (end === null) return null
            at = end + 1
            continue
        }
        token.lastIndex = at
        const match = token.exec(attributes)
        if (!match) break
        at = token.lastIndex
        let value: string | true = true
        if (match[2]) {
            const quote = attributes[at]
            const quoted = quote === '"' || quote === "'"
            if (quoted) at++
            const start = at
            while (at < attributes.length) {
                const char = attributes[at]
                if (char === '{') {
                    const end = closingBrace(attributes, at)
                    if (end !== null) {
                        at = end + 1
                        continue
                    }
                }
                if (quoted ? char === quote : /\s/u.test(char ?? '')) break
                at++
            }
            value = attributes.slice(start, at)
            if (quoted) at++
        }
        if (match[1]?.toLowerCase() === name.toLowerCase()) return value
    }
    return null
}

const inside = (regions: readonly TextRegion[], index: number) =>
    regions.find((region) => region.start <= index && index < region.end)

/** Svelte's closing block markers are markup grammar, not regex expressions. */
function markupBraceEnd(
    text: string,
    open: number,
    svelte: boolean
): number | null {
    if (svelte) {
        const close = /^\/(?:if|each|await|key|snippet)\s*\}/u.exec(
            text.slice(open + 1)
        )
        if (close) return open + close[0].length
        const directive = /^[#:@](?:else\s+if|[a-z]+)\b/u.exec(
            text.slice(open + 1)
        )
        if (directive)
            return closingBrace(text, open, open + 1 + directive[0].length)
    }
    return closingBrace(text, open)
}

interface MarkupOptions {
    readonly svelte?: boolean
    readonly jsx?: boolean
    readonly onTag?: (
        tag: MarkupTag,
        expressions: readonly TextRegion[]
    ) => void
    readonly onExpression?: (region: TextRegion) => void
    /** SFC raw elements are classified at the same cursor as markup, not in a separate tag scan. */
    readonly onRawTag?: (
        tag: RawTag,
        expressions: readonly TextRegion[]
    ) => void
    /** In Markdown, literals and module code are recognized at the same cursor as markup. */
    readonly literalAt?: (
        offset: number,
        insideElement: boolean
    ) => TextRegion | null
}

/**
 * The bodies of markup expressions, outside excluded regions. The same walk
 * can classify Markdown literals, comments, and JSX markup before ESM selection.
 */
export function braceExpressions(
    text: string,
    excluded: readonly TextRegion[] = [],
    options: MarkupOptions = {}
): TextRegion[] {
    const found: TextRegion[] = []
    const elements: string[] = []
    let index = 0
    while (index < text.length) {
        const blocked = inside(excluded, index)
        if (blocked) {
            index = blocked.end
            continue
        }
        const literal = options.literalAt?.(index, elements.length > 0)
        if (literal) {
            index = literal.end
            continue
        }
        const comment = htmlCommentEnd(text, index)
        if (comment !== null) {
            index = comment
            continue
        }
        TAG_OPEN.lastIndex = index
        JSX_FRAGMENT.lastIndex = index
        const fragment = options.jsx ? JSX_FRAGMENT.exec(text) : null
        if (fragment) {
            if (fragment[1] === '/') {
                const match = elements.lastIndexOf('')
                if (match >= 0) elements.length = match
            } else elements.push('')
            index += fragment[0].length
            continue
        }
        const open = TAG_OPEN.exec(text)
        if (open) {
            const attributesStart = index + open[0].length
            const expressions = options.onTag || options.onRawTag ? [] : found
            const end = tagEnd(
                text,
                attributesStart,
                expressions,
                true,
                !options.jsx,
                options.svelte ?? false
            )
            if (end !== null) {
                const name = open[2]
                const selfClosing = /\/\s*$/u.test(
                    text.slice(attributesStart, end)
                )
                if (
                    options.onRawTag &&
                    open[1] !== '/' &&
                    !selfClosing &&
                    (name === 'script' || name === 'style')
                ) {
                    const closing = new RegExp(`<\\/${name}\\s*>`, 'gu')
                    closing.lastIndex = end + 1
                    const close = closing.exec(text)
                    if (!close) break
                    const finish = close.index + close[0].length
                    options.onRawTag(
                        {
                            name,
                            whole: { start: index, end: finish },
                            body: { start: end + 1, end: close.index },
                            attributes: text.slice(attributesStart, end),
                        },
                        expressions
                    )
                    if (!options.onTag) found.push(...expressions)
                    index = finish
                    continue
                }
                if (options.onTag || options.onRawTag)
                    found.push(...expressions)
                if (options.onTag && name) {
                    options.onTag(
                        {
                            name,
                            closing: open[1] === '/',
                            selfClosing,
                            attributes: { start: attributesStart, end },
                            whole: { start: index, end: end + 1 },
                        },
                        expressions
                    )
                }
                if (options.jsx && name) {
                    if (open[1] === '/') {
                        const match = elements.lastIndexOf(name)
                        if (match >= 0) elements.length = match
                    } else if (!selfClosing) {
                        elements.push(name)
                    }
                }
                index = end + 1
                continue
            }
        }
        if (text[index] !== '{' || (options.jsx && escapedAt(text, index))) {
            index += 1
            continue
        }
        const end = markupBraceEnd(text, index, options.svelte ?? false)
        if (end === null) {
            index += 1
            continue
        }
        const region = { start: index + 1, end }
        found.push(region)
        options.onExpression?.(region)
        index = end + 1
    }
    return found
}

export function escapedAt(text: string, at: number): boolean {
    let slash = at - 1
    while (slash >= 0 && text[slash] === '\\') slash--
    return (at - slash - 1) % 2 !== 0
}

/** An opening or closing markup tag with the attribute span in file coordinates. */
export interface MarkupTag {
    readonly name: string
    readonly closing: boolean
    readonly selfClosing: boolean
    readonly attributes: TextRegion
    readonly whole: TextRegion
}

/** Vue tags use HTML quotes, not brace-delimited attribute values. */
export function htmlTagAt(text: string, start: number): MarkupTag | null {
    TAG_OPEN.lastIndex = start
    const open = TAG_OPEN.exec(text)
    if (!open || !open[2]) return null
    const attributesStart = start + open[0].length
    const end = tagEnd(text, attributesStart, undefined, false)
    if (end === null) return null
    return {
        name: open[2].toLowerCase(),
        closing: open[1] === '/',
        selfClosing: /\/\s*$/u.test(text.slice(attributesStart, end)),
        attributes: { start: attributesStart, end },
        whole: { start, end: end + 1 },
    }
}
