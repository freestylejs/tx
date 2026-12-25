/**
 * One source file's text and its two coordinate systems (architecture §10.3): JavaScript strings and the AST count UTF-16 code
 * units, while residual edits, projections and Tailwind's scanner count UTF-8 bytes. Lines break as TypeScript breaks
 * them (LF, CR, CRLF, U+2028, U+2029); columns count UTF-16 code units, 1-based.
 *
 * A lone surrogate encodes as U+FFFD (three bytes), exactly as `TextEncoder` writes it, so `byteLength` always equals the
 * length of `bytes()`.
 */

/** A 1-based line and a 1-based column counted in UTF-16 code units. */
export interface SourcePosition {
    readonly line: number
    readonly column: number
}

/** A half-open range in both coordinate systems, with the position of its start. */
export interface SourceRange extends SourcePosition {
    /** UTF-16 offset of the first code unit. */
    readonly start: number
    /** UTF-16 offset after the last code unit. */
    readonly end: number
    readonly startByte: number
    readonly endByte: number
}

export type SourceTextErrorReason =
    | 'out-of-range'
    | 'splits-character'
    | 'reversed-range'

/** An offset that does not name a character boundary of the text. */
export class SourceTextError extends Error {
    override readonly name = 'SourceTextError'
    readonly reason: SourceTextErrorReason

    constructor(reason: SourceTextErrorReason, message: string) {
        super(message)
        this.reason = reason
    }
}

const LF = 0x0a
const CR = 0x0d
const LINE_SEPARATOR = 0x2028
const PARAGRAPH_SEPARATOR = 0x2029

/** True for the code units that end a line by TypeScript's rule. */
export function isLineTerminator(code: number): boolean {
    return (
        code === LF ||
        code === CR ||
        code === LINE_SEPARATOR ||
        code === PARAGRAPH_SEPARATOR
    )
}

const isHighSurrogate = (code: number): boolean =>
    code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number): boolean =>
    code >= 0xdc00 && code <= 0xdfff

/**
 * The UTF-8 length of the character that starts at `index`, and how many code units it spans. A surrogate pair is one
 * four-byte character; a lone surrogate is U+FFFD.
 */
export function utf8Width(
    text: string,
    index: number
): { bytes: number; units: number } {
    const code = text.charCodeAt(index)
    if (code < 0x80) return { bytes: 1, units: 1 }
    if (code < 0x800) return { bytes: 2, units: 1 }
    if (isHighSurrogate(code) && isLowSurrogate(text.charCodeAt(index + 1)))
        return { bytes: 4, units: 2 }
    return { bytes: 3, units: 1 }
}

/** Index of the last element of a sorted array that is at most `value`. */
function floorIndex(sorted: readonly number[], value: number): number {
    let low = 0
    let high = sorted.length - 1
    while (low < high) {
        const middle = (low + high + 1) >>> 1
        if (sorted[middle]! <= value) low = middle
        else high = middle - 1
    }
    return low
}

export class SourceText {
    readonly #text: string
    /** UTF-16 offset at which each line starts. */
    #lineStarts: number[] | null = null
    /** UTF-8 offset at which each line starts. */
    #lineStartBytes: number[] | null = null
    /** UTF-16 offset at which each line's terminator starts (the text's length for the last line). */
    #lineContentEnds: number[] | null = null
    /** Whether a line's content, before its terminator, is ASCII: there offsets map by arithmetic. */
    #asciiLines: boolean[] | null = null
    #byteLength = -1
    #bytes: Uint8Array | undefined

    constructor(text: string) {
        this.#text = text
    }

    #ensureIndexed(): void {
        if (this.#lineStarts !== null) return
        const text = this.#text
        const length = text.length
        const lineStarts = [0]
        const lineStartBytes = [0]
        const lineContentEnds: number[] = []
        const asciiLines: boolean[] = []
        let bytes = 0
        let ascii = true
        let index = 0
        while (index < length) {
            const code = text.charCodeAt(index)
            if (code < 0x80) {
                if (code === LF) {
                    bytes += 1
                    lineContentEnds.push(index)
                    asciiLines.push(ascii)
                    index += 1
                    lineStarts.push(index)
                    lineStartBytes.push(bytes)
                    ascii = true
                } else if (code === CR) {
                    const units =
                        index + 1 < length && text.charCodeAt(index + 1) === LF
                            ? 2
                            : 1
                    bytes += units
                    lineContentEnds.push(index)
                    asciiLines.push(ascii)
                    index += units
                    lineStarts.push(index)
                    lineStartBytes.push(bytes)
                    ascii = true
                } else {
                    bytes += 1
                    index += 1
                }
                continue
            }
            if (code === LINE_SEPARATOR || code === PARAGRAPH_SEPARATOR) {
                bytes += 3
                lineContentEnds.push(index)
                asciiLines.push(ascii)
                index += 1
                lineStarts.push(index)
                lineStartBytes.push(bytes)
                ascii = true
                continue
            }
            ascii = false
            if (code < 0x800) {
                bytes += 2
                index += 1
            } else if (
                isHighSurrogate(code) &&
                isLowSurrogate(text.charCodeAt(index + 1))
            ) {
                bytes += 4
                index += 2
            } else {
                bytes += 3
                index += 1
            }
        }
        asciiLines.push(ascii)
        lineContentEnds.push(length)
        this.#lineStarts = lineStarts
        this.#lineStartBytes = lineStartBytes
        this.#lineContentEnds = lineContentEnds
        this.#asciiLines = asciiLines
        this.#byteLength = bytes
    }

    get text(): string {
        return this.#text
    }

    /** Length in UTF-16 code units. */
    get length(): number {
        return this.#text.length
    }

    /** Length of the UTF-8 encoding. */
    get byteLength(): number {
        this.#ensureIndexed()
        return this.#byteLength
    }

    get lineCount(): number {
        this.#ensureIndexed()
        return this.#lineStarts!.length
    }

    /** The UTF-8 encoding, computed once. */
    bytes(): Uint8Array {
        this.#bytes ??= new TextEncoder().encode(this.#text)
        return this.#bytes
    }

    /** The UTF-8 offset of a UTF-16 offset. Throws when the offset is outside the text or inside a surrogate pair. */
    byteOffset(offset: number): number {
        this.#assertUtf16Boundary(offset)
        this.#ensureIndexed()
        const lineStarts = this.#lineStarts!
        const line = floorIndex(lineStarts, offset)
        const lineStart = lineStarts[line]!
        let bytes = this.#lineStartBytes![line]!
        if (this.#asciiLines![line]) return bytes + (offset - lineStart)
        const text = this.#text
        let index = lineStart
        while (index < offset) {
            const code = text.charCodeAt(index)
            if (code < 0x80) {
                bytes += 1
                index += 1
            } else if (code < 0x800) {
                bytes += 2
                index += 1
            } else if (
                isHighSurrogate(code) &&
                isLowSurrogate(text.charCodeAt(index + 1))
            ) {
                bytes += 4
                index += 2
            } else {
                bytes += 3
                index += 1
            }
        }
        return bytes
    }

    /** The UTF-16 offset of a UTF-8 offset. Throws when the offset is outside the text or inside a character. */
    utf16Offset(byteOffset: number): number {
        this.#ensureIndexed()
        if (
            !Number.isInteger(byteOffset) ||
            byteOffset < 0 ||
            byteOffset > this.#byteLength
        ) {
            throw new SourceTextError(
                'out-of-range',
                `Byte offset ${byteOffset} is outside 0..${this.#byteLength}`
            )
        }
        const lineStartBytes = this.#lineStartBytes!
        const line = floorIndex(lineStartBytes, byteOffset)
        let index = this.#lineStarts![line]!
        let bytes = lineStartBytes[line]!
        if (
            this.#asciiLines![line] &&
            index + (byteOffset - bytes) <= this.#lineContentEnds![line]!
        ) {
            return index + (byteOffset - bytes)
        }
        const text = this.#text
        while (bytes < byteOffset) {
            const code = text.charCodeAt(index)
            if (code < 0x80) {
                bytes += 1
                index += 1
            } else if (code < 0x800) {
                bytes += 2
                index += 1
            } else if (
                isHighSurrogate(code) &&
                isLowSurrogate(text.charCodeAt(index + 1))
            ) {
                bytes += 4
                index += 2
            } else {
                bytes += 3
                index += 1
            }
        }
        if (bytes !== byteOffset) {
            throw new SourceTextError(
                'splits-character',
                `Byte offset ${byteOffset} falls inside a character`
            )
        }
        return index
    }

    /** The 1-based line and UTF-16 column of a UTF-16 offset. */
    position(offset: number): SourcePosition {
        this.#assertUtf16Boundary(offset)
        this.#ensureIndexed()
        const lineStarts = this.#lineStarts!
        const line = floorIndex(lineStarts, offset)
        return { line: line + 1, column: offset - lineStarts[line]! + 1 }
    }

    /** The range `[start, end)` (UTF-16 offsets) in both coordinate systems. */
    range(start: number, end: number): SourceRange {
        if (end < start) {
            throw new SourceTextError(
                'reversed-range',
                `Range ${start}..${end} runs backwards`
            )
        }
        const { line, column } = this.position(start)
        return {
            start,
            end,
            startByte: this.byteOffset(start),
            endByte: this.byteOffset(end),
            line,
            column,
        }
    }

    /** The range of a UTF-8 byte span. */
    rangeOfBytes(startByte: number, endByte: number): SourceRange {
        if (endByte < startByte) {
            throw new SourceTextError(
                'reversed-range',
                `Byte range ${startByte}..${endByte} runs backwards`
            )
        }
        return this.range(
            this.utf16Offset(startByte),
            this.utf16Offset(endByte)
        )
    }

    #assertUtf16Boundary(offset: number): void {
        if (
            !Number.isInteger(offset) ||
            offset < 0 ||
            offset > this.#text.length
        ) {
            throw new SourceTextError(
                'out-of-range',
                `Offset ${offset} is outside 0..${this.#text.length}`
            )
        }
        if (
            offset > 0 &&
            isHighSurrogate(this.#text.charCodeAt(offset - 1)) &&
            isLowSurrogate(this.#text.charCodeAt(offset))
        ) {
            throw new SourceTextError(
                'splits-character',
                `Offset ${offset} falls inside a surrogate pair`
            )
        }
    }
}
