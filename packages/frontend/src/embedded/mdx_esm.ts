import { parseSync } from 'oxc-parser'
import { moduleBlockEnd as lexicalBlockEnd } from './expression_lexer.ts'

type Continues = (line: string) => boolean

const parse = (code: string) =>
    parseSync('prelude.tsx', code, { lang: 'tsx', astType: 'ts' })

/** Line starts outside complete parser statements and comments may end the module. */
function outsideLine(
    code: string,
    parsed: ReturnType<typeof parse>,
    continues: Continues
): number {
    let statement = 0
    let comment = 0
    for (let at = code.indexOf('\n') + 1; at > 0 && at < code.length;) {
        let node = parsed.program.body[statement]
        while (node && node.end <= at) node = parsed.program.body[++statement]
        let note = parsed.comments[comment]
        while (note && note.end <= at) note = parsed.comments[++comment]
        const newline = code.indexOf('\n', at)
        const end = newline < 0 ? code.length : newline
        if (
            !(node && node.start < at && at < node.end) &&
            !(note && note.start < at && at < note.end) &&
            !continues(code.slice(at, end).trim())
        )
            return at
        at = newline + 1
    }
    return code.length
}

/**
 * A complete TSX statement, not a punctuation heuristic, owns its internal
 * lines. Oxc can often recover the ESM statements even when the following
 * Markdown isn't JS. If recovery loses the program, parse at natural block
 * boundaries and the parser’s reported error lines. Malformed code retains a region
 * for the normal fail-closed syntax diagnostic.
 */
export function esmBlockEnd(
    text: string,
    start: number,
    continues: Continues
): number {
    const code = text.slice(start)
    const boundary = (end: number): number | undefined => {
        const prefix = code.slice(0, end)
        const parsed = parse(prefix)
        const at = outsideLine(prefix, parsed, continues)
        if (parsed.errors.length === 0) return at
        // Some syntax errors (e.g. a paragraph of plain words) cause Oxc to
        // discard the whole program. Try the parser's error line as well as
        // its surviving statement boundary, rather than every line of JSX.
        const candidates = new Set<number>([at])
        for (const error of parsed.errors) {
            for (const label of error.labels)
                candidates.add(prefix.lastIndexOf('\n', label.start - 1) + 1)
        }
        for (const candidate of [...candidates].sort((a, b) => a - b)) {
            if (candidate <= 0 || candidate >= end) continue
            const newline = prefix.indexOf('\n', candidate)
            if (
                continues(
                    prefix.slice(candidate, newline < 0 ? end : newline).trim()
                )
            )
                continue
            const complete = prefix.slice(0, candidate)
            const result = parse(complete)
            if (result.errors.length === 0)
                return outsideLine(complete, result, continues)
        }
        return undefined
    }
    // A blank line after complete code separates ESM from Markdown, even
    // when the Markdown would happen to be a legal JS continuation.
    // An incomplete TSX statement may contain its own blank lines.
    const blanks = /\n(?:[ \t\r]*\n)+/gu
    for (const match of code.matchAll(blanks)) {
        const at = match.index + match[0].length
        const newline = code.indexOf('\n', at)
        if (
            continues(
                code.slice(at, newline < 0 ? code.length : newline).trim()
            )
        )
            continue
        const end = boundary(at)
        if (end !== undefined) return start + end
    }

    const recovered = boundary(code.length)
    if (recovered !== undefined) return start + recovered

    return lexicalBlockEnd(text, start, continues)
}
