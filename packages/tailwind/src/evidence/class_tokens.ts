/**
 * The class names a selector holds, read by CSS Syntax tokenization: `.name` is a class token, with its escapes
 * decoded (`.\70 -4` is `p-4`). Text inside attribute selectors (`[data-code=".p-4"]`), strings and comments is not a
 * class token. Pseudo-class arguments (`:is()`, `:not()`, `:where()`, `:has()`) are selectors and count.
 */
export function classTokens(selector: string): ReadonlySet<string> {
    if (selector.indexOf('.') === -1) return EMPTY_CLASSES
    return new SelectorReader(selector).classes()
}

/** Whether `selector` holds a class token exactly equal to `name`. */
export function holdsClass(selector: string, name: string): boolean {
    if (selector.indexOf('.') === -1) return false
    return new SelectorReader(selector).classes().has(name)
}

const EMPTY_CLASSES: ReadonlySet<string> = new Set()

function isHex(code: number): boolean {
    return (
        (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 70) ||
        (code >= 97 && code <= 102)
    )
}

function isWhitespace(code: number): boolean {
    return (
        code === 32 || code === 9 || code === 10 || code === 13 || code === 12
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

class SelectorReader {
    readonly #text: string
    readonly #length: number
    #at = 0

    constructor(text: string) {
        this.#text = text
        this.#length = text.length
    }

    classes(): ReadonlySet<string> {
        const found = new Set<string>()
        const text = this.#text
        const length = this.#length
        while (this.#at < length) {
            const code = text.charCodeAt(this.#at)
            if (code === 91) this.#skipBrackets()
            else if (code === 34 || code === 39) this.#skipString(code)
            else if (code === 47 && text.charCodeAt(this.#at + 1) === 42)
                this.#skipComment()
            else if (code === 92) this.#readEscape()
            else if (code === 46) {
                this.#at++
                const name = this.#readIdentifier()
                if (name !== null) found.add(name)
            } else this.#at++
        }
        return found
    }

    /** An identifier at the cursor, or `null` (the cursor stays) when none starts here. */
    #readIdentifier(): string | null {
        const start = this.#at
        const text = this.#text
        const length = this.#length
        let name = ''
        let runStart = start
        while (this.#at < length) {
            const code = text.charCodeAt(this.#at)
            if (code === 92) {
                if (this.#at + 1 >= length) break
                if (this.#at > runStart) name += text.slice(runStart, this.#at)
                name += this.#readEscape()
                runStart = this.#at
            } else if (
                isIdent(code) &&
                (name !== '' || this.#at > runStart || isIdentStart(code))
            ) {
                this.#at++
            } else break
        }
        if (this.#at > runStart) {
            name =
                name === ''
                    ? text.slice(runStart, this.#at)
                    : name + text.slice(runStart, this.#at)
        }
        if (name === '') this.#at = start
        return name === '' ? null : name
    }

    /** One escape at the cursor (`\` then 1 to 6 hex digits and one whitespace, or any one character), decoded. */
    #readEscape(): string {
        const text = this.#text
        const length = this.#length
        this.#at++
        if (this.#at >= length) return ''
        const first = text.charCodeAt(this.#at)
        if (!isHex(first)) {
            this.#at++
            return text.charAt(this.#at - 1)
        }
        const hexStart = this.#at
        const hexLimit = Math.min(length, hexStart + 6)
        while (this.#at < hexLimit && isHex(text.charCodeAt(this.#at)))
            this.#at++
        const digits = text.slice(hexStart, this.#at)
        if (this.#at < length && isWhitespace(text.charCodeAt(this.#at)))
            this.#at++
        const code = Number.parseInt(digits, 16)
        return code === 0 ||
            code > 0x10ffff ||
            (code >= 0xd800 && code <= 0xdfff)
            ? '\uFFFD'
            : String.fromCodePoint(code)
    }

    #skipString(quote: number): void {
        const text = this.#text
        const length = this.#length
        this.#at++
        while (this.#at < length) {
            const code = text.charCodeAt(this.#at)
            if (code === 92) this.#at += 2
            else {
                this.#at++
                if (code === quote) return
            }
        }
    }

    #skipComment(): void {
        const end = this.#text.indexOf('*/', this.#at + 2)
        this.#at = end === -1 ? this.#length : end + 2
    }

    /** An attribute selector `[...]`, with its strings and escapes. */
    #skipBrackets(): void {
        const text = this.#text
        const length = this.#length
        this.#at++
        while (this.#at < length) {
            const code = text.charCodeAt(this.#at)
            if (code === 34 || code === 39) this.#skipString(code)
            else if (code === 92) this.#at += 2
            else {
                this.#at++
                if (code === 93) return
            }
        }
    }
}
