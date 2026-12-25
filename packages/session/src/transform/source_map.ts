/**
 * The source map of a residual (architecture §8; V3, https://tc39.es/ecma426/): the compiler's edits replace TX-owned ranges
 * of a module; everything else keeps its bytes. Untouched text and the slices an edit copies map back to where they
 * stand in the file, at every line start and every boundary between identifier and other characters, so each
 * identifier, operator and literal lands on the column it was written at. Text an edit writes maps to the start of
 * the range it replaced. Lines break where ECMAScript breaks them (LF, CR, CRLF, U+2028, U+2029); columns count UTF-16
 * code units, as V3 and browsers do. Coordinates are the file's, so an embedded frontend's file maps as it is.
 */
import path from 'node:path'
import type { Edit } from '@tailwind-x/compiler'

/** A V3 source map with one source: the module itself, with its text. */
export interface SourceMapV3 {
    readonly version: 3
    readonly file: string
    readonly sources: readonly [string]
    readonly sourcesContent: readonly [string]
    readonly names: readonly []
    readonly mappings: string
}

const BASE64 =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function vlq(value: number): string {
    let rest = value < 0 ? (-value << 1) | 1 : value << 1
    let out = ''
    do {
        let digit = rest & 31
        rest >>>= 5
        if (rest > 0) digit |= 32
        out += BASE64[digit]
    } while (rest > 0)
    return out
}

const isBreak = (code: number) =>
    code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029
const isWord = (code: number) =>
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x24 ||
    code === 0x5f ||
    code >= 0x80

/** Line and column of each offset of a text, by its line starts. */
class Lines {
    readonly #starts: number[] = [0]

    constructor(text: string) {
        for (let at = 0; at < text.length; at += 1) {
            const code = text.charCodeAt(at)
            if (!isBreak(code)) continue
            if (code === 0x0d && text.charCodeAt(at + 1) === 0x0a) at += 1
            this.#starts.push(at + 1)
        }
    }

    at(offset: number): { line: number; column: number } {
        let low = 0
        let high = this.#starts.length - 1
        while (low < high) {
            const middle = (low + high + 1) >> 1
            if (this.#starts[middle]! <= offset) low = middle
            else high = middle - 1
        }
        return { line: low, column: offset - this.#starts[low]! }
    }
}

/** Writes generated text and its mappings, segment by segment. */
class MappingWriter {
    readonly #original: Lines
    #lines: string[][] = [[]]
    #column = 0
    #previous = { column: 0, line: 0, sourceColumn: 0 }
    code = ''

    constructor(original: Lines) {
        this.#original = original
    }

    /** `text` copied from `source` at `from`: a segment at each line start and word boundary. */
    copy(source: string, from: number, to: number): void {
        for (let at = from; at < to; at += 1) {
            const code = source.charCodeAt(at)
            const boundary =
                at === from ||
                this.#column === 0 ||
                isWord(code) !== isWord(source.charCodeAt(at - 1))
            if (boundary && !isBreak(code)) this.#segment(at)
            this.#write(source, at)
        }
    }

    /** `text` written by an edit: one segment at its start, at `origin`. */
    write(text: string, origin: number): void {
        for (let at = 0; at < text.length; at += 1) {
            if (at === 0 || this.#column === 0) this.#segment(origin)
            this.#write(text, at)
        }
    }

    #write(text: string, at: number): void {
        const code = text.charCodeAt(at)
        this.code += text[at]
        // A CR before an LF is the first half of one break: the line ends at the LF.
        if (
            !isBreak(code) ||
            (code === 0x0d && text.charCodeAt(at + 1) === 0x0a)
        ) {
            this.#column += 1
            return
        }
        this.#lines.push([])
        this.#column = 0
        this.#previous.column = 0
    }

    #segment(offset: number): void {
        const { line, column } = this.#original.at(offset)
        const previous = this.#previous
        this.#lines
            .at(-1)!
            .push(
                vlq(this.#column - previous.column) +
                    vlq(0) +
                    vlq(line - previous.line) +
                    vlq(column - previous.sourceColumn)
            )
        this.#previous = { column: this.#column, line, sourceColumn: column }
    }

    get mappings(): string {
        return this.#lines.map((segments) => segments.join(',')).join(';')
    }
}

/** The residual of `text` under `edits` (as the compiler's `applyEdits` writes it) and its source map. */
export function residualWithMap(
    file: string,
    text: string,
    edits: readonly Edit[]
): { code: string; map: SourceMapV3 } {
    const writer = new MappingWriter(new Lines(text))
    let at = 0
    for (const edit of [...edits].sort(
        (left, right) => left.range[0] - right.range[0]
    )) {
        writer.copy(text, at, edit.range[0])
        for (const part of edit.parts)
            if (typeof part === 'string') writer.write(part, edit.range[0])
            else writer.copy(text, part.copy[0], part.copy[1])
        at = edit.range[1]
    }
    writer.copy(text, at, text.length)
    return {
        code: writer.code,
        map: {
            version: 3,
            file: path.basename(file),
            sources: [file],
            sourcesContent: [text],
            names: [],
            mappings: writer.mappings,
        },
    }
}
