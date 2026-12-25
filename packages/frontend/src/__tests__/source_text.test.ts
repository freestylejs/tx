import { Buffer } from 'node:buffer'
import { describe, expect, test } from 'vitest'
import { OxcSourceParser, SourceText, SourceTextError } from '../index.ts'
import { forEachChild, isAstNode, type AstNode } from '../ast.ts'
import {
    isUtf16Boundary,
    mulberry32,
    randomText,
    referencePosition,
    utf8Length,
} from './support/reference.ts'

/** Every UTF-16 and UTF-8 offset of `text` against the Buffer reference, in both directions: the mismatches. */
function offsetViolations(text: string): string[] {
    const source = new SourceText(text)
    const violations: string[] = []
    const check = (label: string, actual: unknown, expected: unknown) => {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
            violations.push(
                `${label}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`
            )
        }
    }
    const rejects = (label: string, run: () => unknown) => {
        try {
            violations.push(`${label}: accepted as ${JSON.stringify(run())}`)
        } catch (error) {
            if (!(error instanceof SourceTextError))
                violations.push(`${label}: ${String(error)}`)
        }
    }
    check('byteLength', source.byteLength, utf8Length(text))
    check('bytes', [...source.bytes()], [...Buffer.from(text, 'utf8')])
    const boundaryBytes = new Set<number>()
    for (let offset = 0; offset <= text.length; offset += 1) {
        if (!isUtf16Boundary(text, offset)) {
            rejects(`byteOffset(${offset})`, () => source.byteOffset(offset))
            continue
        }
        const byte = utf8Length(text.slice(0, offset))
        boundaryBytes.add(byte)
        check(`byteOffset(${offset})`, source.byteOffset(offset), byte)
        check(`utf16Offset(${byte})`, source.utf16Offset(byte), offset)
        check(
            `position(${offset})`,
            source.position(offset),
            referencePosition(text, offset)
        )
    }
    for (let byte = 0; byte <= source.byteLength; byte += 1) {
        if (!boundaryBytes.has(byte))
            rejects(`utf16Offset(${byte})`, () => source.utf16Offset(byte))
    }
    rejects('byteOffset(length + 1)', () => source.byteOffset(text.length + 1))
    rejects('byteOffset(-1)', () => source.byteOffset(-1))
    rejects('utf16Offset(byteLength + 1)', () =>
        source.utf16Offset(source.byteLength + 1)
    )
    return violations
}

// Session reference B3: lines break as TypeScript breaks them, and columns count UTF-16 code
// units, so the astral character on the literal's line takes two.
const WRAPPED = [
    'import { tx } from "@tailwind-x/core/entries/app";',
    '// carriage return\r// line separator\u2028// paragraph separator\u2029// — 줄',
    'export const wrapped = tx.create({',
    '    root: {',
    '        padding: ("p-4"),',
    '        margin: "m-1" as const,',
    '        gap: "gap-2" satisfies string,',
    '        color: "text-red-500"!,',
    '        /* \u{1F3A8} */ inset: ["inset-0"],',
    '    },',
    '});',
    '',
].join('\r\n')

function literals(program: AstNode): AstNode[] {
    const found: AstNode[] = []
    const visit = (node: AstNode): void => {
        if (node.type === 'Literal') found.push(node)
        forEachChild(node, visit)
    }
    visit(program)
    return found
}

describe('SourceText offsets', () => {
    test.each([
        ['ascii', 'const a = "p-4"\n'],
        ['korean', 'const 한글 = "글자"\nexport const v = "p-4 é"\n'],
        ['astral', 'const a = "\u{1F3A8}"; // \u{1F319}\u{1F319}\nconst b = 1'],
        ['crlf', 'const 한글 = "raw";\r\nconst value = "bg-red-500";\r\n'],
        ['mixed newlines', 'a\nb\r\nc\rd\u2028e\u2029f\r\n\r\n\n\r'],
        ['terminator first and last', '\u2028한\u{1F3A8}\r'],
        ['wrapped literal (B3)', WRAPPED],
        ['empty', ''],
    ])('%s: every offset maps exactly both ways', (_, text) =>
        expect(offsetViolations(text)).toEqual([])
    )

    test('seeded fuzz: 300 texts over every character width and line terminator', () => {
        for (let seed = 1; seed <= 300; seed += 1) {
            const rng = mulberry32(seed)
            const text = randomText(rng, Math.floor(rng() * 60))
            expect(offsetViolations(text), `${JSON.stringify(text)}`).toEqual(
                []
            )
        }
    })

    test('a lone surrogate counts as U+FFFD, as TextEncoder writes it', () => {
        const text = 'a\ud800b\udc00c'
        const source = new SourceText(text)
        expect(source.byteLength).toBe(new TextEncoder().encode(text).length)
        expect(source.byteOffset(2)).toBe(4)
        expect(source.utf16Offset(4)).toBe(2)
    })

    test('B3: the literal after CR, U+2028, U+2029 and an astral comment has line 12 and a UTF-16 column', () => {
        const parsed = new OxcSourceParser().parse(
            '/src/Wrapped.ts',
            new SourceText(WRAPPED)
        )
        if (!parsed.ok)
            throw new Error(
                parsed.issues.map((issue) => issue.message).join('\n')
            )
        const inset = literals(parsed.program).find(
            (node) =>
                isAstNode(node) &&
                WRAPPED.slice(node.start, node.end) === '"inset-0"'
        )!
        const range = parsed.source.range(inset.start, inset.end)
        expect(
            Buffer.from(WRAPPED)
                .subarray(range.startByte, range.endByte)
                .toString()
        ).toBe('"inset-0"')
        const before = WRAPPED.slice(0, range.start).split(
            /\r\n|\r|\n|\u2028|\u2029/u
        )
        expect(range.line).toBe(before.length)
        expect(range.line).toBe(12)
        expect(range.column).toBe(before.at(-1)!.length + 1)
        expect(range.column).toBe([...before.at(-1)!].length + 2)
        expect(
            parsed.source.rangeOfBytes(range.startByte, range.endByte)
        ).toEqual(range)
    })

    test('oxc spans are UTF-16 offsets: every literal of an astral, Korean, CRLF source slices to its raw text', () => {
        const text =
            'const 한 = "\u{1F3A8}";\r\nconst b = "글\u{1F319}"\u2028; const c = `x${"é"}`\n'
        const parsed = new OxcSourceParser().parse(
            '/x.ts',
            new SourceText(text)
        )
        if (!parsed.ok) throw new Error('parse failed')
        const raws = literals(parsed.program).map((node) =>
            text.slice(node.start, node.end)
        )
        expect(raws).toEqual(['"\u{1F3A8}"', '"글\u{1F319}"', '"é"'])
    })

    test('reversed ranges are rejected', () => {
        const source = new SourceText('abc')
        expect(() => source.range(2, 1)).toThrow(SourceTextError)
        expect(() => source.rangeOfBytes(2, 1)).toThrow(SourceTextError)
    })
})
