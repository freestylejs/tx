/**
 * The projection of a source file (architecture §5, §8): the text Tailwind's scanner reads, with every range TX owns blanked.
 * Each character of an owned range becomes as many spaces as its UTF-8 bytes, and every line terminator stays where it
 * is, so byte offsets, line numbers and every unowned byte are exactly the source's.
 */
import {
    isLineTerminator,
    SourceText,
    SourceTextError,
    utf8Width,
} from './source_text.ts'

/** A half-open range of UTF-16 offsets that TX owns. */
export interface OwnedRange {
    readonly start: number
    readonly end: number
}

export type ProjectionErrorReason = 'invalid-range'

/** An owned range that does not lie on character boundaries of the source. */
export class ProjectionError extends Error {
    override readonly name = 'ProjectionError'
    readonly reason: ProjectionErrorReason
    readonly range: OwnedRange

    constructor(
        reason: ProjectionErrorReason,
        range: OwnedRange,
        message: string
    ) {
        super(message)
        this.reason = reason
        this.range = range
    }
}

/** A projected source: the scanner's text plus the normalized ranges that produced it. */
export class Projection {
    readonly #source: SourceText
    readonly #text: string
    readonly #ranges: readonly OwnedRange[]
    #bytes: Uint8Array | undefined

    private constructor(
        source: SourceText,
        text: string,
        ranges: readonly OwnedRange[]
    ) {
        this.#source = source
        this.#text = text
        this.#ranges = ranges
    }

    /**
     * Project `source` with `owned` blanked. Ranges may overlap or touch; they are united. A range that is reversed, out
     * of bounds or splits a surrogate pair is a {@link ProjectionError}.
     */
    static of(source: SourceText, owned: readonly OwnedRange[]): Projection {
        if (owned.length === 0) return new Projection(source, source.text, [])
        const ranges = normalize(source, owned)
        if (ranges.length === 0) return new Projection(source, source.text, [])
        const text = source.text
        const parts: string[] = []
        let cursor = 0
        for (const range of ranges) {
            parts.push(text.slice(cursor, range.start))
            parts.push(blank(text, range.start, range.end))
            cursor = range.end
        }
        parts.push(text.slice(cursor))
        return new Projection(source, parts.join(''), ranges)
    }

    get source(): SourceText {
        return this.#source
    }

    /** The projected text. Its UTF-8 encoding has the source's length and line terminators. */
    get text(): string {
        return this.#text
    }

    /** The owned ranges, sorted, united and without empty ranges (UTF-16 offsets of the source). */
    get ranges(): readonly OwnedRange[] {
        return this.#ranges
    }

    /** The owned ranges as UTF-8 byte spans of the source. */
    byteRanges(): readonly OwnedRange[] {
        return this.#ranges.map((range) => ({
            start: this.#source.byteOffset(range.start),
            end: this.#source.byteOffset(range.end),
        }))
    }

    /** The projected text's UTF-8 encoding: the bytes the scanner reads. */
    bytes(): Uint8Array {
        this.#bytes ??= new TextEncoder().encode(this.#text)
        return this.#bytes
    }
}

/** Spaces for every byte of `text[start, end)`, keeping each line terminator. */
function blank(text: string, start: number, end: number): string {
    let result = ''
    let spaces = 0
    let index = start
    while (index < end) {
        const code = text.charCodeAt(index)
        if (code < 0x80) {
            if (code === 0x0a || code === 0x0d) {
                result += ' '.repeat(spaces) + text[index]
                spaces = 0
            } else spaces += 1
            index += 1
            continue
        }
        if (isLineTerminator(code)) {
            result += ' '.repeat(spaces) + text[index]
            spaces = 0
            index += 1
            continue
        }
        const width = utf8Width(text, index)
        spaces += width.bytes
        index += width.units
    }
    return result + ' '.repeat(spaces)
}

function normalize(
    source: SourceText,
    owned: readonly OwnedRange[]
): readonly OwnedRange[] {
    for (const range of owned) {
        if (range.end < range.start) {
            throw new ProjectionError(
                'invalid-range',
                range,
                `Owned range ${range.start}..${range.end} runs backwards`
            )
        }
        try {
            source.byteOffset(range.start)
            source.byteOffset(range.end)
        } catch (error) {
            if (!(error instanceof SourceTextError)) throw error
            throw new ProjectionError(
                'invalid-range',
                range,
                `Owned range ${range.start}..${range.end} is not a character range of the source: ${error.message}`
            )
        }
    }
    const sorted = owned
        .filter((range) => range.end > range.start)
        .toSorted((a, b) => a.start - b.start || a.end - b.end)
    const result: OwnedRange[] = []
    for (const range of sorted) {
        const previous = result.at(-1)
        if (previous && range.start <= previous.end) {
            if (range.end > previous.end)
                result[result.length - 1] = {
                    start: previous.start,
                    end: range.end,
                }
            continue
        }
        result.push({ start: range.start, end: range.end })
    }
    return result
}
