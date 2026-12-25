/**
 * Independent reference answers for the frontend's text tests, computed the slow and obvious way with Node's `Buffer`:
 * the code under test never shares an algorithm with its oracle.
 */
import { Buffer } from 'node:buffer'

/** Deterministic seeded PRNG (mulberry32), so every fuzz case is reproducible from its seed. */
export function mulberry32(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

export const utf8Length = (text: string): number =>
    Buffer.byteLength(text, 'utf8')

/** Line and UTF-16 column of `offset`, with lines started after each break of the whole text (CRLF is one break). */
export function referencePosition(
    text: string,
    offset: number
): { line: number; column: number } {
    let line = 1
    let lineStart = 0
    for (const match of text.matchAll(/\r\n|\r|\n|\u2028|\u2029/gu)) {
        const next = match.index + match[0].length
        if (next > offset) break
        line += 1
        lineStart = next
    }
    return { line, column: offset - lineStart + 1 }
}

/** Whether a UTF-16 offset is a character boundary (not inside a surrogate pair). */
export function isUtf16Boundary(text: string, offset: number): boolean {
    if (offset <= 0 || offset >= text.length) return true
    const before = text.charCodeAt(offset - 1)
    const after = text.charCodeAt(offset)
    return !(
        before >= 0xd800 &&
        before <= 0xdbff &&
        after >= 0xdc00 &&
        after <= 0xdfff
    )
}

/** Byte offsets of every LF and CR byte. */
export function newlineBytes(bytes: Uint8Array): number[] {
    const result: number[] = []
    for (const [index, byte] of bytes.entries())
        if (byte === 0x0a || byte === 0x0d) result.push(index)
    return result
}

const ALPHABET = [
    'a',
    'Z',
    ' ',
    '"',
    '\t',
    'é',
    '한',
    '글',
    '\u{1F3A8}',
    '\u{1F319}',
    '\r\n',
    '\n',
    '\r',
    '\u2028',
    '\u2029',
    'tx',
    'p-4',
]

/** A random text over ASCII, two-, three- and four-byte characters and every line terminator. */
export function randomText(rng: () => number, length: number): string {
    let text = ''
    for (let index = 0; index < length; index += 1)
        text += ALPHABET[Math.floor(rng() * ALPHABET.length)]
    return text
}

/** Random half-open ranges on character boundaries of `text`. */
export function randomRanges(
    rng: () => number,
    text: string,
    count: number
): { start: number; end: number }[] {
    const boundaries: number[] = []
    for (let offset = 0; offset <= text.length; offset += 1)
        if (isUtf16Boundary(text, offset)) boundaries.push(offset)
    const pick = () => boundaries[Math.floor(rng() * boundaries.length)]!
    return Array.from({ length: count }, () => {
        const a = pick()
        const b = pick()
        return { start: Math.min(a, b), end: Math.max(a, b) }
    })
}

/**
 * The projection by definition: the source's bytes, each byte of a UTF-16 range replaced by a space unless it is a byte
 * of a line terminator (LF, CR, U+2028, U+2029).
 */
export function referenceProjection(
    text: string,
    ranges: readonly { start: number; end: number }[]
): Buffer {
    const bytes = Buffer.from(text, 'utf8')
    for (const range of ranges) {
        let index = range.start
        while (index < range.end) {
            const code = text.codePointAt(index)!
            const units = code > 0xffff ? 2 : 1
            const startByte = utf8Length(text.slice(0, index))
            const width = utf8Length(text.slice(index, index + units))
            const terminator =
                code === 0x0a ||
                code === 0x0d ||
                code === 0x2028 ||
                code === 0x2029
            if (!terminator) bytes.fill(0x20, startByte, startByte + width)
            index += units
        }
    }
    return bytes
}
