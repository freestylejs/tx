/**
 * How Tailwind splits a candidate (its `segment()`, `utils/segment.ts`): the variants at `:`, a value and its modifier
 * at `/`. TX splits class text only this way, so it reads the parts Tailwind reads.
 */

/** The closer of each opener Tailwind's `segment()` nests. */
const CLOSERS: Readonly<Record<string, string>> = {
    '(': ')',
    '[': ']',
    '{': '}',
}

/**
 * The positions of `separator` in `input` outside every nesting, as Tailwind's own `segment()` finds them: a backslash
 * escapes the next character, a quoted run (`'…'`, `"…"`, escapes inside) is skipped whole, and `(`, `[`, `{` nest
 * until their matching closer (a stray closer is text). So `data-[label='[']:x` has one separator.
 */
export function separatorPositions(input: string, separator: string): number[] {
    const positions: number[] = []
    const closers: string[] = []
    for (let index = 0; index < input.length; index += 1) {
        const char = input[index]!
        if (closers.length === 0 && char === separator) {
            positions.push(index)
            continue
        }
        if (char === '\\') index += 1
        else if (char === "'" || char === '"') {
            while (++index < input.length) {
                const next = input[index]
                if (next === '\\') index += 1
                else if (next === char) break
            }
        } else if (char in CLOSERS) closers.push(CLOSERS[char]!)
        else if (char === closers.at(-1)) closers.pop()
    }
    return positions
}

/** `input` split at each `separator` outside every nesting (`separatorPositions`). */
export function segment(input: string, separator: string): string[] {
    const parts: string[] = []
    let start = 0
    for (const position of separatorPositions(input, separator)) {
        parts.push(input.slice(start, position))
        start = position + 1
    }
    parts.push(input.slice(start))
    return parts
}
