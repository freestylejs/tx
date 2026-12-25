// The CSS a page applies for an entry stylesheet. A page imports the
// stylesheet, so Vite serves it as a module that applies the CSS text with its
// style updater (`const __vite__css = "<the text>"`); that text is what the
// browser applies.

const STYLE_CONSTANT = /const __vite__css = ("(?:[^"\\]|\\.)*")/u

/** The CSS text of a stylesheet module served by Vite's dev server; a module that holds none is an error. */
export function deliveredCss(module: string): string {
    const literal = STYLE_CONSTANT.exec(module)?.[1]
    if (literal === undefined)
        throw new Error(
            'the served stylesheet module holds no __vite__css text'
        )
    const text: unknown = JSON.parse(literal)
    if (typeof text !== 'string')
        throw new Error('the served __vite__css is not a string')
    return text
}
