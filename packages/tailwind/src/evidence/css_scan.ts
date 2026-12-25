/**
 * Pure CSS Syntax Level 3 range-scanning helpers for strings, comments, escapes, blocks, and class tokens in
 * selectors. Contains no framework-specific knowledge.
 */

// CSS Syntax Level 3 §4.3.6: an ASCII-case-insensitive `url(` whose first non-whitespace char is not `"` or `'`
// starts an unquoted <url-token>.
const UNQUOTED_URL = /(?:^|[^A-Za-z0-9_\\-])url\(\s*(?!["'])/iu

/**
 * CSS Syntax Level 3 §4.3.6: returns `true` when `css` contains an unquoted `url(` token so the scanner can bail out
 * conservatively to `PrintedSheet`.
 */
export function hasUnquotedUrl(css: string): boolean {
    return UNQUOTED_URL.test(css)
}

/**
 * CSS Syntax Level 3 §5.4.2: at-rule names are matched ASCII-case-insensitively. Returns `true` for `@keyframes` and
 * any mixed-case or vendor-prefixed variant whose name ends with `keyframes`.
 */
export function isKeyframesAtRuleName(name: string): boolean {
    return name.toLowerCase().endsWith('keyframes')
}

/** Returns `true` when `css[start..end]` contains a CSS comment start (`/*`). */
export function hasCommentInRange(
    css: string,
    start: number,
    end: number
): boolean {
    for (let i = start; i + 1 < end; i++)
        if (css.charCodeAt(i) === 47 && css.charCodeAt(i + 1) === 42)
            return true
    return false
}

export function isCssWhitespace(code: number): boolean {
    return (
        code === 32 || code === 9 || code === 10 || code === 13 || code === 12
    )
}

function isHex(code: number): boolean {
    return (
        (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 70) ||
        (code >= 97 && code <= 102)
    )
}

function isIdentStart(code: number): boolean {
    return (
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122) ||
        code === 95 ||
        code === 45 ||
        code >= 0x80
    )
}

function isIdent(code: number): boolean {
    return isIdentStart(code) || (code >= 48 && code <= 57)
}

/** Reads an at-rule name starting right after `@` up to `end`. */
export function readAtRuleName(
    css: string,
    start: number,
    end: number
): string {
    let i = start
    while (i < end) {
        const code = css.charCodeAt(i)
        if (
            isCssWhitespace(code) ||
            code === 40 ||
            code === 59 ||
            code === 123 ||
            code === 47
        )
            break
        i++
    }
    return css.slice(start, i)
}

/** Skips a quoted CSS string starting at `start` (the opening quote); returns index after closing quote or `-1`. */
export function skipStringAt(
    css: string,
    len: number,
    start: number,
    quote: number
): number {
    let i = start + 1
    while (i < len) {
        const code = css.charCodeAt(i)
        if (code === 92) {
            i += 2
            continue
        }
        i++
        if (code === quote) return i
    }
    return -1
}

/**
 * Scans a selector, at-rule prelude, or declaration from `start` until `{` (123), `;` (59), or `}` (125) at
 * parenthesis/bracket depth 0. Returns `{ term, pos }`, with `term = -1` on unterminated input.
 */
export function scanStatementHeader(
    css: string,
    len: number,
    start: number
): { readonly term: number; readonly pos: number } {
    let pos = start
    let parens = 0
    let brackets = 0
    while (pos < len) {
        const code = css.charCodeAt(pos)
        if (code === 92) {
            pos += 2
            continue
        }
        if (code === 34 || code === 39) {
            const next = skipStringAt(css, len, pos, code)
            if (next === -1) return { term: -1, pos }
            pos = next
            continue
        }
        if (code === 47 && css.charCodeAt(pos + 1) === 42) {
            const end = css.indexOf('*/', pos + 2)
            if (end === -1) return { term: -1, pos }
            pos = end + 2
            continue
        }
        if (code === 40) parens++
        else if (code === 41 && parens > 0) parens--
        else if (code === 91) brackets++
        else if (code === 93 && brackets > 0) brackets--
        else if (
            parens === 0 &&
            brackets === 0 &&
            (code === 123 || code === 59 || code === 125)
        )
            return { term: code, pos }
        pos++
    }
    return { term: -1, pos }
}

/**
 * If the block starting at `openPos` (`{`) has no nested `{`, returns its closing `}` index; `-1` if nested; `-2` if
 * malformed (unterminated string/comment or EOF).
 */
export function skipFlatBlockAt(
    css: string,
    len: number,
    openPos: number
): number {
    let i = openPos + 1
    while (i < len) {
        const code = css.charCodeAt(i)
        if (code === 125) return i
        if (code === 123) return -1
        if (code === 92) {
            i += 2
            continue
        }
        if (code === 34 || code === 39) {
            i = skipStringAt(css, len, i, code)
            if (i === -1) return -2
            continue
        }
        if (code === 47 && css.charCodeAt(i + 1) === 42) {
            const end = css.indexOf('*/', i + 2)
            if (end === -1) return -2
            i = end + 2
            continue
        }
        i++
    }
    return -2
}

/** Skips a balanced `{ ... }` block starting at `openPos`; returns its closing `}` index or `-1` on EOF/error. */
export function skipBalancedBlock(
    css: string,
    len: number,
    openPos: number
): number {
    let depth = 1
    let i = openPos + 1
    while (i < len) {
        const code = css.charCodeAt(i)
        if (code === 92) {
            i += 2
            continue
        }
        if (code === 34 || code === 39) {
            i = skipStringAt(css, len, i, code)
            if (i === -1) return -1
            continue
        }
        if (code === 47 && css.charCodeAt(i + 1) === 42) {
            const end = css.indexOf('*/', i + 2)
            if (end === -1) return -1
            i = end + 2
            continue
        }
        if (code === 123) depth++
        else if (code === 125) {
            depth--
            if (depth === 0) return i
        }
        i++
    }
    return -1
}

/**
 * Reads class tokens in `css[start..end]` and returns the distinct ones present in `wanted`, or `null` when none
 * match (zero allocations on miss).
 */
export function matchSelectorClasses(
    css: string,
    start: number,
    end: number,
    wanted: ReadonlySet<string>
): string[] | null {
    let matched: string[] | null = null
    let at = start
    while (at < end) {
        const code = css.charCodeAt(at)
        if (code === 91) {
            at = skipBracketsInRange(css, at, end)
        } else if (code === 34 || code === 39) {
            at = skipStringInRange(css, at, end, code)
        } else if (
            code === 47 &&
            at + 1 < end &&
            css.charCodeAt(at + 1) === 42
        ) {
            const close = css.indexOf('*/', at + 2)
            at = close === -1 || close + 2 > end ? end : close + 2
        } else if (code === 92) {
            at = readEscapeInRange(css, at, end).next
        } else if (code === 46) {
            at++
            const ident = readIdentifierInRange(css, at, end)
            at = ident.next
            if (ident.name !== null && wanted.has(ident.name)) {
                if (matched === null) matched = [ident.name]
                else if (!matched.includes(ident.name)) matched.push(ident.name)
            }
        } else {
            at++
        }
    }
    return matched
}

/** Adds every class token in `css[start..end]` to `out`. */
export function addSelectorClasses(
    css: string,
    start: number,
    end: number,
    out: Set<string>
): void {
    let at = start
    while (at < end) {
        const code = css.charCodeAt(at)
        if (code === 91) {
            at = skipBracketsInRange(css, at, end)
        } else if (code === 34 || code === 39) {
            at = skipStringInRange(css, at, end, code)
        } else if (
            code === 47 &&
            at + 1 < end &&
            css.charCodeAt(at + 1) === 42
        ) {
            const close = css.indexOf('*/', at + 2)
            at = close === -1 || close + 2 > end ? end : close + 2
        } else if (code === 92) {
            at = readEscapeInRange(css, at, end).next
        } else if (code === 46) {
            at++
            const ident = readIdentifierInRange(css, at, end)
            at = ident.next
            if (ident.name !== null) out.add(ident.name)
        } else {
            at++
        }
    }
}

function readIdentifierInRange(
    css: string,
    start: number,
    end: number
): { readonly name: string | null; readonly next: number } {
    let at = start
    let name = ''
    let runStart = start
    while (at < end) {
        const code = css.charCodeAt(at)
        if (code === 92) {
            if (at + 1 >= end) break
            if (at > runStart) name += css.slice(runStart, at)
            const esc = readEscapeInRange(css, at, end)
            name += esc.value
            at = esc.next
            runStart = at
        } else if (
            isIdent(code) &&
            (name !== '' || at > runStart || isIdentStart(code))
        ) {
            at++
        } else {
            break
        }
    }
    if (at > runStart) {
        name =
            name === ''
                ? css.slice(runStart, at)
                : name + css.slice(runStart, at)
    }
    return name === '' ? { name: null, next: start } : { name, next: at }
}

function readEscapeInRange(
    css: string,
    start: number,
    end: number
): { readonly value: string; readonly next: number } {
    let at = start + 1
    if (at >= end) return { value: '', next: at }
    const first = css.charCodeAt(at)
    if (!isHex(first)) return { value: css.charAt(at), next: at + 1 }
    const hexStart = at
    const hexLimit = Math.min(end, hexStart + 6)
    while (at < hexLimit && isHex(css.charCodeAt(at))) at++
    const digits = css.slice(hexStart, at)
    if (at < end && isCssWhitespace(css.charCodeAt(at))) at++
    const code = Number.parseInt(digits, 16)
    const value =
        code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
            ? '\uFFFD'
            : String.fromCodePoint(code)
    return { value, next: at }
}

function skipStringInRange(
    css: string,
    start: number,
    end: number,
    quote: number
): number {
    let at = start + 1
    while (at < end) {
        const code = css.charCodeAt(at)
        if (code === 92) at += 2
        else {
            at++
            if (code === quote) return at
        }
    }
    return end
}

function skipBracketsInRange(css: string, start: number, end: number): number {
    let at = start + 1
    while (at < end) {
        const code = css.charCodeAt(at)
        if (code === 34 || code === 39)
            at = skipStringInRange(css, at, end, code)
        else if (code === 92) at += 2
        else {
            at++
            if (code === 93) return at
        }
    }
    return end
}
