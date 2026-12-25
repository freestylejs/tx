/**
 * The lexical boundaries of JavaScript in markup. Literal text never supplies
 * delimiters or identifiers; template substitutions recursively enter code.
 */
import type { TextRegion } from './markup_scanner.ts'

interface Token extends TextRegion {
    readonly kind: 'word' | 'punctuation' | 'literal'
    readonly depth: number
}
type Visitor = (token: Token) => void

const WORD = /[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*/uy
const NUMBER = /(?:\d|\.\d)[\w.]*(?:[eE][+-]?\d+)?/uy
const PREFIX_WORDS = new Set([
    'return',
    'throw',
    'case',
    'delete',
    'void',
    'typeof',
    'instanceof',
    'in',
    'of',
    'new',
    'yield',
    'await',
    'else',
    'do',
    'extends',
])
const CONTROL = new Set(['if', 'while', 'for', 'with', 'switch', 'catch'])
const OPERATOR = /^(?:[=+\-*/%<>!~&|^?:;,]|=>)$/u
const BACKTICK = '\u0060'

function quotedEnd(text: string, start: number, limit: number): number {
    const quote = text[start]
    let at = start + 1
    while (at < limit && text[at] !== quote) at += text[at] === '\\' ? 2 : 1
    return Math.min(at + 1, limit)
}

function commentEnd(text: string, at: number, limit: number): number | null {
    if (text.startsWith('//', at)) {
        const end = text.indexOf('\n', at + 2)
        return end < 0 ? limit : Math.min(end, limit)
    }
    if (text.startsWith('/*', at)) {
        const end = text.indexOf('*/', at + 2)
        return end < 0 ? limit : Math.min(end + 2, limit)
    }
    return null
}

/** A slash in an expression-start position can open a regex, including character classes and escapes. */
function regexEnd(text: string, start: number, limit: number): number | null {
    let inClass = false
    for (let at = start + 1; at < limit; at++) {
        const char = text[at]
        if (
            char === '\n' ||
            char === '\r' ||
            char === '\u2028' ||
            char === '\u2029'
        )
            return null
        if (char === '\\') {
            at++
            continue
        }
        if (char === '[') inClass = true
        else if (char === ']') inClass = false
        else if (char === '/' && !inClass) {
            WORD.lastIndex = at + 1
            return WORD.exec(text) ? Math.min(WORD.lastIndex, limit) : at + 1
        }
    }
    return null
}

interface Group {
    readonly close: string
    readonly regexAfter: boolean
}

function scanCode(
    text: string,
    start: number,
    limit: number,
    stopAtBrace: boolean,
    visit?: Visitor,
    baseDepth = 0,
    stopBefore?: (at: number, previous: string, depth: number) => boolean
): number | null {
    const groups: Group[] = []
    let at = start
    let previous = ''
    let regexAllowed = true
    const emit = (end: number, kind: Token['kind']) =>
        visit?.({ start: at, end, kind, depth: baseDepth + groups.length })
    while (at < limit) {
        if (stopBefore?.(at, previous, groups.length)) return at
        const char = text.charAt(at)
        if (/\s/u.test(char)) {
            at++
            continue
        }
        const comment = commentEnd(text, at, limit)
        if (comment !== null) {
            at = comment
            continue
        }
        let literalEnd: number | null = null
        if (char === '"' || char === "'")
            literalEnd = quotedEnd(text, at, limit)
        else if (char === BACKTICK)
            literalEnd = templateEnd(
                text,
                at,
                limit,
                visit,
                baseDepth + groups.length + 1
            )
        else if (char === '/' && regexAllowed)
            literalEnd = regexEnd(text, at, limit)
        if (literalEnd !== null) {
            emit(literalEnd, 'literal')
            at = literalEnd
            previous = 'literal'
            regexAllowed = false
            continue
        }
        WORD.lastIndex = at
        const word = WORD.exec(text)
        if (word && WORD.lastIndex <= limit) {
            const end = WORD.lastIndex
            emit(end, 'word')
            regexAllowed =
                previous !== '.' &&
                previous !== '?.' &&
                PREFIX_WORDS.has(word[0])
            previous = word[0]
            at = end
            continue
        }
        NUMBER.lastIndex = at
        if (NUMBER.exec(text) && NUMBER.lastIndex <= limit) {
            emit(NUMBER.lastIndex, 'literal')
            at = NUMBER.lastIndex
            previous = 'literal'
            regexAllowed = false
            continue
        }
        const pair = text.slice(at, at + 2)
        const token = ['++', '--', '?.', '=>'].includes(pair) ? pair : char
        if (token === '}' && groups.length === 0 && stopAtBrace) return at
        emit(at + token.length, 'punctuation')
        if (token === '(' || token === '[' || token === '{') {
            groups.push({
                close: token === '(' ? ')' : token === '[' ? ']' : '}',
                // Control-statement parentheses and statement blocks may be followed by a regex.
                regexAfter:
                    token === '('
                        ? CONTROL.has(previous)
                        : token === '{' &&
                          ((previous === ')' && regexAllowed) ||
                              ['else', 'do', 'try', 'finally', ';'].includes(
                                  previous
                              )),
            })
            regexAllowed = true
        } else if (token === ')' || token === ']' || token === '}') {
            const group = groups.at(-1)
            if (group?.close === token) groups.pop()
            regexAllowed = group?.close === token && group.regexAfter
        } else if (token !== '++' && token !== '--') {
            // TS's postfix non-null assertion, like postfix increment, ends an operand.
            regexAllowed =
                token === '!' && !regexAllowed ? false : OPERATOR.test(token)
        }
        previous = token
        at += token.length
    }
    return stopAtBrace ? null : limit
}

function templateEnd(
    text: string,
    open: number,
    limit: number,
    visit: Visitor | undefined,
    depth: number
): number {
    let at = open + 1
    while (at < limit) {
        if (text[at] === '\\') at += 2
        else if (text[at] === BACKTICK) return at + 1
        else if (text.startsWith('${', at)) {
            const close = scanCode(text, at + 2, limit, true, visit, depth)
            if (close === null) return limit
            at = close + 1
        } else at++
    }
    return limit
}

export function closingBrace(
    text: string,
    open: number,
    codeStart = open + 1
): number | null {
    return scanCode(text, codeStart, text.length, true)
}

/** End a module prelude at a top-level prose line, never inside a JavaScript literal or group. */
export function moduleBlockEnd(
    text: string,
    start: number,
    continues: (line: string) => boolean
): number {
    return (
        scanCode(
            text,
            start,
            text.length,
            false,
            undefined,
            0,
            (at, previous, depth) => {
                if (at === start || depth > 0 || text[at - 1] !== '\n')
                    return false
                if (
                    (OPERATOR.test(previous) && previous !== ';') ||
                    PREFIX_WORDS.has(previous) ||
                    [
                        'import',
                        'export',
                        'from',
                        'as',
                        'const',
                        'let',
                        'var',
                    ].includes(previous)
                )
                    return false
                const newline = text.indexOf('\n', at)
                return !continues(
                    text.slice(at, newline < 0 ? text.length : newline).trim()
                )
            }
        ) ?? text.length
    )
}

/** Find a framework separator word outside nested JavaScript, comments and literals. */
export function topLevelWord(
    text: string,
    region: TextRegion,
    words: ReadonlySet<string>,
    last = false
): TextRegion | undefined {
    let found: TextRegion | undefined
    scanCode(text, region.start, region.end, false, (token) => {
        if (
            (!found || last) &&
            token.depth === 0 &&
            token.kind === 'word' &&
            words.has(text.slice(token.start, token.end)) &&
            /\s/u.test(text.charAt(token.start - 1)) &&
            /\s/u.test(text.charAt(token.end))
        )
            found = { start: token.start, end: token.end }
    })
    return found
}

/** Locate a top-level framework delimiter, excluding literals and nested groups. */
export function topLevelPunctuation(
    text: string,
    region: TextRegion,
    punctuation: string
): TextRegion | undefined {
    let found: TextRegion | undefined
    scanCode(text, region.start, region.end, false, (token) => {
        if (
            !found &&
            token.depth === 0 &&
            token.kind === 'punctuation' &&
            text.slice(token.start, token.end) === punctuation
        )
            found = { start: token.start, end: token.end }
    })
    return found
}

/** Lexical member uses for framework syntax that cannot be parsed as a standalone JS expression. */
export function lexicalMemberUses(
    text: string,
    region: TextRegion
): TextRegion[] {
    const tokens: Token[] = []
    scanCode(text, region.start, region.end, false, (token) => {
        // A template's nested code has already been visited; its raw literal contains no names.
        if (token.kind !== 'literal' || text[token.start] !== BACKTICK)
            tokens.push(token)
    })
    const uses: TextRegion[] = []
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]
        if (!token || token.kind !== 'word') continue
        const previous = tokens[i - 1]
        const next = tokens[i + 1]
        if (!next || next.depth !== token.depth || next.kind !== 'punctuation')
            continue
        const operator = text.slice(next.start, next.end)
        if (!['.', '?.', '['].includes(operator)) continue
        if (
            previous?.depth === token.depth &&
            ['.', '?.'].includes(text.slice(previous.start, previous.end))
        )
            continue
        uses.push({ start: token.start, end: token.end })
    }
    return uses
}
