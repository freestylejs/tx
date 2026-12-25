/**
 * The top-level at-rules of a stylesheet that the theme checks read: the custom properties each `@theme` block
 * declares, and the name each `@custom-variant` registers, with where they are written. It knows comments, strings
 * and nested blocks, and nothing else of CSS; Tailwind reports neither duplicate (TX1257, TX1268), so TX looks itself.
 */

/** A name and where it is written: 1-based line and column, in UTF-16 code units. */
export interface OutlineName {
    readonly name: string
    readonly line: number
    readonly column: number
}

export interface CssOutline {
    /** Every `--name` an `@theme` block declares, in source order. */
    readonly themeVariables: readonly OutlineName[]
    /** Every `@custom-variant <name>`, at the `@`, in source order. */
    readonly customVariants: readonly OutlineName[]
}

const NAME = /[-\w]/u

export function cssOutline(text: string): CssOutline {
    return new OutlineScanner(text).scan()
}

class OutlineScanner {
    readonly #text: string
    #at = 0
    #line = 1
    #lineStart = 0
    readonly #themeVariables: OutlineName[] = []
    readonly #customVariants: OutlineName[] = []

    constructor(text: string) {
        this.#text = text
    }

    scan(): CssOutline {
        let depth = 0
        /** The depth of the open `@theme` block's body, `null` outside one. */
        let theme: number | null = null
        /** Whether the next token at the theme body's depth starts a declaration. */
        let declarationStart = false
        while (this.#at < this.#text.length) {
            const char = this.#text[this.#at]!
            if (this.#skipTrivia()) continue
            if (char === '{') {
                depth += 1
                declarationStart = theme === depth
                this.#advance()
            } else if (char === '}') {
                if (theme === depth) theme = null
                depth = Math.max(0, depth - 1)
                declarationStart = theme === depth
                this.#advance()
            } else if (char === ';') {
                declarationStart = theme === depth
                this.#advance()
            } else if (char === '@' && depth === 0) {
                const place = this.#place()
                this.#advance()
                const keyword = this.#word()
                if (keyword === 'theme') theme = depth + 1
                else if (keyword === 'custom-variant') {
                    this.#skipSpaces()
                    const name = this.#word()
                    if (name !== '')
                        this.#customVariants.push({ name, ...place })
                }
                declarationStart = false
            } else if (
                declarationStart &&
                char === '-' &&
                this.#text[this.#at + 1] === '-'
            ) {
                const place = this.#place()
                const name = this.#word()
                this.#themeVariables.push({ name, ...place })
                declarationStart = false
            } else {
                if (!/\s/u.test(char)) declarationStart = false
                this.#advance()
            }
        }
        return {
            themeVariables: this.#themeVariables,
            customVariants: this.#customVariants,
        }
    }

    /** Skips a comment or a string; `true` when it did. */
    #skipTrivia(): boolean {
        const char = this.#text[this.#at]
        if (char === '/' && this.#text[this.#at + 1] === '*') {
            const end = this.#text.indexOf('*/', this.#at + 2)
            this.#advanceTo(end < 0 ? this.#text.length : end + 2)
            return true
        }
        if (char === '"' || char === "'") {
            this.#advance()
            while (this.#at < this.#text.length) {
                const next = this.#text[this.#at]
                if (next === '\\') this.#advance()
                else if (next === char || next === '\n') break
                this.#advance()
            }
            this.#advance()
            return true
        }
        return false
    }

    #skipSpaces(): void {
        while (
            this.#at < this.#text.length &&
            /\s/u.test(this.#text[this.#at]!)
        )
            this.#advance()
    }

    #word(): string {
        const start = this.#at
        while (this.#at < this.#text.length && NAME.test(this.#text[this.#at]!))
            this.#advance()
        return this.#text.slice(start, this.#at)
    }

    #place(): { line: number; column: number } {
        return { line: this.#line, column: this.#at - this.#lineStart + 1 }
    }

    #advance(): void {
        if (this.#text[this.#at] === '\n') {
            this.#line += 1
            this.#lineStart = this.#at + 1
        }
        this.#at += 1
    }

    #advanceTo(end: number): void {
        while (this.#at < end) this.#advance()
    }
}
