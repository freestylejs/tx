import type { TextRegion } from './markup_scanner.ts'

type Container =
    | { readonly kind: 'quote' }
    | { readonly kind: 'list'; readonly indent: number }

/** CommonMark indentation is measured in columns, with tab stops every four columns. */
function expanded(line: string): string {
    let result = ''
    for (const char of line)
        result += char === '\t' ? ' '.repeat(4 - (result.length % 4)) : char
    return result
}

function lineAt(text: string, start: number): { line: string; end: number } {
    const newline = text.indexOf('\n', start)
    const end = newline < 0 ? text.length : newline + 1
    return {
        line: expanded(
            text.slice(start, newline < 0 ? end : newline).replace(/\r$/u, '')
        ),
        end,
    }
}

function enter(line: string, container: Container): string | undefined {
    if (container.kind === 'quote') {
        const marker = /^ {0,3}> ?/u.exec(line)
        return marker ? line.slice(marker[0].length) : undefined
    }
    if (line.trim() === '') return ''
    const prefix = ' '.repeat(container.indent)
    return line.startsWith(prefix) ? line.slice(prefix.length) : undefined
}

/** Recognize one new container in the current block's content. */
function openContainer(
    line: string
): { container: Container; rest: string } | undefined {
    const quote = /^ {0,3}> ?/u.exec(line)
    if (quote)
        return {
            container: { kind: 'quote' },
            rest: line.slice(quote[0].length),
        }
    const item = /^ {0,3}(?:[-+*]|\d{1,9}[.)])( +|$)/u.exec(line)
    if (!item) return undefined
    const padding = item[1]?.length ?? 0
    const indent =
        item[0].length - padding + (padding >= 1 && padding <= 4 ? padding : 1)
    return { container: { kind: 'list', indent }, rest: line.slice(indent) }
}

/**
 * Fences belong to the block containers that opened them. The line cursor
 * retains list continuation widths and quote markers; leaving a container
 * also ends an unclosed fence, without consuming the next outer block.
 */
export class MarkdownFences {
    readonly #text: string
    #containers: Container[] = []

    constructor(text: string) {
        this.#text = text
    }

    get insideContainer(): boolean {
        return this.#containers.length !== 0
    }

    at(start: number): TextRegion | null {
        const { line, end } = lineAt(this.#text, start)
        let content = line
        let depth = 0
        for (const container of this.#containers) {
            const rest = enter(content, container)
            if (rest === undefined) break
            content = rest
            depth++
        }
        this.#containers.length = depth
        for (
            let next = openContainer(content);
            next;
            next = openContainer(content)
        ) {
            this.#containers.push(next.container)
            content = next.rest
        }
        const opening = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(content)
        const marker = opening?.[1]
        if (!marker || (marker[0] === '`' && opening?.[2]?.includes('`')))
            return null

        const closing = new RegExp(
            '^ {0,3}' + marker[0] + '{' + marker.length + ',} *$',
            'u'
        )
        let at = end
        while (at < this.#text.length) {
            const next = lineAt(this.#text, at)
            let body = next.line
            for (const container of this.#containers) {
                const rest = enter(body, container)
                if (rest === undefined) return { start, end: at }
                body = rest
            }
            if (closing.test(body)) return { start, end: next.end }
            at = next.end
        }
        return { start, end: at }
    }
}
