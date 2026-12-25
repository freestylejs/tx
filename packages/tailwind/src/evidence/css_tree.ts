/**
 * A parser for the CSS Tailwind prints (`candidatesToCss`): rules, at-rules (with or without a block), declarations
 * with `!important`, comments, strings and parentheses. It yields the node shape of Tailwind's AST (`CssNode`), so CSS
 * text goes through the same flattening as the AST (the per-commit re-check of architecture §4.4).
 */
import type { CssNode } from './class_ast.ts'

export class CssParseError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'CssParseError'
    }
}

export function parseCss(css: string): CssNode[] {
    const parser = new Parser(css)
    const nodes = parser.block(false)
    return nodes
}

class Parser {
    readonly #css: string
    #index = 0

    constructor(css: string) {
        this.#css = css
    }

    block(nested: boolean): CssNode[] {
        const nodes: CssNode[] = []
        for (;;) {
            this.#skipSpaceAndComments()
            if (this.#index >= this.#css.length) {
                if (nested) throw new CssParseError('unclosed block')
                return nodes
            }
            if (this.#css[this.#index] === '}') {
                if (!nested)
                    throw new CssParseError(`stray } at ${this.#index}`)
                this.#index += 1
                return nodes
            }
            const { text, end } = this.#readUntilStop()
            const prelude = text.trim()
            if (end === '{') {
                const children = this.block(true)
                nodes.push(
                    prelude.startsWith('@')
                        ? atRule(prelude, children)
                        : { kind: 'rule', selector: prelude, nodes: children }
                )
            } else if (prelude.startsWith('@')) nodes.push(atRule(prelude, []))
            else if (prelude.length > 0)
                nodes.push(declaration(text.trimStart()))
            if (end === '}') {
                if (!nested)
                    throw new CssParseError(`stray } at ${this.#index}`)
                return nodes
            }
        }
    }

    /** Reads up to the next `{`, `;` or `}` outside strings and parentheses; consumes `{` and `;`, not `}`. */
    #readUntilStop(): { text: string; end: '{' | ';' | '}' | 'eof' } {
        const start = this.#index
        let depth = 0
        let quote: string | null = null
        for (; this.#index < this.#css.length; this.#index += 1) {
            const character = this.#css[this.#index]
            if (quote !== null) {
                if (character === '\\') this.#index += 1
                else if (character === quote) quote = null
                continue
            }
            if (character === '\\') this.#index += 1
            else if (character === '"' || character === "'") quote = character
            else if (character === '(' || character === '[') depth += 1
            else if (character === ')' || character === ']') depth -= 1
            else if (depth === 0 && (character === '{' || character === ';')) {
                const text = this.#css.slice(start, this.#index)
                this.#index += 1
                return { text, end: character }
            } else if (depth === 0 && character === '}')
                return { text: this.#css.slice(start, this.#index), end: '}' }
        }
        return { text: this.#css.slice(start), end: 'eof' }
    }

    #skipSpaceAndComments(): void {
        for (;;) {
            while (/\s/u.test(this.#css[this.#index] ?? '')) this.#index += 1
            if (this.#css.startsWith('/*', this.#index)) {
                const end = this.#css.indexOf('*/', this.#index + 2)
                if (end === -1) throw new CssParseError('unclosed comment')
                this.#index = end + 2
                continue
            }
            return
        }
    }
}

function atRule(prelude: string, nodes: CssNode[]): CssNode {
    const match = /^(@[\w-]+)\s*([\s\S]*)$/u.exec(prelude)
    if (match === null) throw new CssParseError(`bad at-rule ${prelude}`)
    return {
        kind: 'at-rule',
        name: match[1] ?? '',
        params: (match[2] ?? '').trim(),
        nodes,
    }
}

function declaration(text: string): CssNode {
    const colon = text.indexOf(':')
    if (colon === -1) throw new CssParseError(`bad declaration ${text}`)
    // Tailwind prints `property: value`; the value keeps its own whitespace (`--tw-blur:  ;` sets a space).
    let value = text.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    const important = /\s*!important$/u.test(value)
    if (important) value = value.replace(/\s*!important$/u, '')
    return {
        kind: 'declaration',
        property: text.slice(0, colon).trim(),
        value,
        important,
    }
}
