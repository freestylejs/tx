import { Buffer } from 'node:buffer'
import { describe, expect, test } from 'vitest'
import { child, forEachChild, isIdentifier, type AstNode } from '../ast.ts'
import {
    OxcSourceParser,
    Projection,
    ProjectionError,
    ScopeTracker,
    SourceText,
    type OwnedRange,
} from '../index.ts'
import {
    mulberry32,
    newlineBytes,
    randomRanges,
    randomText,
    referenceProjection,
} from './support/reference.ts'

/** The stand-in owner: every `tx.*(…)` call whose receiver is the module's `tx` import. */
function txCallRanges(fileName: string, text: string): OwnedRange[] {
    const parsed = new OxcSourceParser().parse(fileName, new SourceText(text))
    if (!parsed.ok)
        throw new Error(
            `${fileName}: ${parsed.issues.map((issue) => issue.message).join('; ')}`
        )
    const tracker = ScopeTracker.of(parsed.program, text)
    const ranges: OwnedRange[] = []
    const visit = (node: AstNode): void => {
        if (node.type === 'CallExpression') {
            const callee = child(node, 'callee')
            const receiver =
                callee?.type === 'MemberExpression'
                    ? child(callee, 'object')
                    : undefined
            if (
                receiver &&
                isIdentifier(receiver) &&
                tracker.isModuleBinding(receiver)
            ) {
                ranges.push({ start: node.start, end: node.end })
                return
            }
        }
        forEachChild(node, visit)
    }
    visit(parsed.program)
    return ranges
}

/**
 * Every byte outside the owned ranges is the source's; every owned byte is a space or the source's line terminator;
 * the encoding has the source's length and newline offsets. The violations, empty when the projection holds.
 */
function projectionViolations(text: string, projection: Projection): string[] {
    const original = Buffer.from(text, 'utf8')
    const projected = Buffer.from(projection.text, 'utf8')
    const violations: string[] = []
    if (projected.length !== original.length)
        violations.push(`length ${projected.length} != ${original.length}`)
    if (!Buffer.from(projection.bytes()).equals(projected))
        violations.push('bytes() differs from the text')
    if (newlineBytes(projected).join() !== newlineBytes(original).join())
        violations.push('newline offsets moved')
    if (!projected.equals(referenceProjection(text, projection.ranges)))
        violations.push('differs from the definition')
    const owned = new Uint8Array(original.length)
    for (const range of projection.byteRanges())
        owned.fill(1, range.start, range.end)
    for (const [index, byte] of original.entries()) {
        if (owned[index] === 0 && projected[index] !== byte)
            violations.push(`raw byte ${index} changed`)
    }
    return violations
}

// The base source of the projection fuzz.
const BASE_SOURCE = [
    'import { tx } from "@tailwind-x/core/entries/app";',
    '',
    '// user comment',
    'export const tokens = tx.defineTokens({',
    '  color: {',
    '    surface: tx.token(),',
    '    accent: tx.token(),',
    '  },',
    '  radius: {',
    '    panel: tx.token(),',
    '  },',
    '});',
    '',
    'export const theme = tx.createTheme(tokens, {',
    '  color: {',
    '    surface: ["#ffffff", "#111318"],',
    '    accent: ["#315efb", "#8aa4ff"],',
    '  },',
    '  radius: {',
    '    panel: "0.75rem",',
    '  },',
    '});',
    '',
    'export const styles = tx.create({',
    '  root: {',
    '    backgroundColor: tokens.color.surface,',
    '    borderRadius: tokens.radius.panel,',
    '    $hover: {',
    '      color: tokens.color.accent,',
    '    },',
    '  },',
    '});',
    '',
    'export const raw = <div className="text-sm font-medium" />;',
    '',
].join('\n')

const TX_SECRETS = ['#ffffff', '#111318', '#315efb', '#8aa4ff', '0.75rem']
const RAW_PRESERVED = ['text-sm', 'font-medium']

function insertComments(
    source: string,
    count: number,
    rng: () => number,
    unicode: boolean
): string {
    const lines = source.split('\n')
    const targets = new Set<number>()
    while (targets.size < Math.min(count, lines.length))
        targets.add(Math.floor(rng() * lines.length))
    const output: string[] = []
    for (const [index, line] of lines.entries()) {
        if (targets.has(index)) {
            const filler = unicode
                ? '커스텀 주석 🌙 emoji ✓ "quoted" \\backslash'
                : 'plain comment; "quoted" \\backslash'
            output.push(`// ${filler}${index}`)
        }
        output.push(line)
    }
    return output.join('\n')
}

function variant(seed: number): string {
    const rng = mulberry32(seed)
    const useCrlf = rng() < 0.3
    const commentCount = Math.floor(rng() * 4)
    const unicodeComments = rng() < 0.4
    const blankCount = Math.floor(rng() * 3)
    const trailing = rng() < 0.5
    const tabIndent = rng() < 0.3
    let source = insertComments(BASE_SOURCE, commentCount, rng, unicodeComments)
    const lines = source.split('\n')
    for (let index = 0; index < blankCount; index += 1) {
        lines.splice(
            Math.min(lines.length - 1, Math.floor(rng() * lines.length)),
            0,
            ''
        )
    }
    source = lines.join('\n')
    if (trailing) {
        source = source
            .split('\n')
            .map((line) =>
                rng() < 0.25 && line.trim() !== '' ? `${line}   ` : line
            )
            .join('\n')
    }
    if (tabIndent) {
        source = source
            .split('\n')
            .map((line) => (line.startsWith('  ') ? `\t${line}` : line))
            .join('\n')
    }
    return useCrlf ? source.replace(/\n/gu, '\r\n') : source
}

describe('Projection', () => {
    test('fuzz (main projection_fuzz): 120 seeded variants keep bytes and newlines and leak no TX-owned text', () => {
        let crlf = 0
        for (let seed = 1; seed <= 120; seed += 1) {
            const text = variant(seed)
            if (text.includes('\r\n')) crlf += 1
            const ranges = txCallRanges(`/virtual/fuzz-${seed}.tsx`, text)
            expect(ranges.length, `seed ${seed}: tx calls`).toBe(3)
            const projection = Projection.of(new SourceText(text), ranges)
            expect(projectionViolations(text, projection)).toEqual([])
            for (const secret of TX_SECRETS)
                expect(
                    projection.text.includes(secret),
                    `seed ${seed}: ${secret}`
                ).toBe(false)
            for (const kept of RAW_PRESERVED)
                expect(
                    projection.text.includes(kept),
                    `seed ${seed}: ${kept}`
                ).toBe(true)
        }
        expect(crlf).toBeGreaterThan(0)
    })

    test('fuzz: identical seeds give identical projections', () => {
        for (const seed of [7, 42, 99]) {
            const text = variant(seed)
            const first = Projection.of(
                new SourceText(text),
                txCallRanges('/virtual/a.tsx', text)
            )
            const second = Projection.of(
                new SourceText(text),
                txCallRanges('/virtual/a.tsx', text)
            )
            expect(first.text).toBe(second.text)
        }
    })

    test('random ranges over astral, Korean, CRLF and U+2028 text equal the byte-wise definition', () => {
        for (let seed = 1; seed <= 400; seed += 1) {
            const rng = mulberry32(seed)
            const text = randomText(rng, 1 + Math.floor(rng() * 50))
            const ranges = randomRanges(rng, text, Math.floor(rng() * 5))
            const projection = Projection.of(new SourceText(text), ranges)
            expect(projectionViolations(text, projection)).toEqual([])
        }
    })

    test('multibyte text and CRLF keep every unowned byte exact', () => {
        const text = 'const 한글 = "raw";\r\nconst value = "bg-red-500";\r\n'
        const start = 'const 한글 = "raw";\r\n'.length
        const projection = Projection.of(new SourceText(text), [
            { start, end: text.length },
        ])
        expect(projectionViolations(text, projection)).toEqual([])
        expect(projection.text.startsWith('const 한글 = "raw";\r\n')).toBe(true)
        expect(projection.text.endsWith('\r\n')).toBe(true)
        expect(projection.text.includes('bg-red-500')).toBe(false)
        expect(projection.byteRanges()).toEqual([
            {
                start: Buffer.byteLength('const 한글 = "raw";\r\n'),
                end: Buffer.byteLength(text),
            },
        ])
    })

    test('an astral character becomes four spaces and a line separator stays', () => {
        const text = 'a\u{1F3A8}\u2028한b'
        const projection = Projection.of(new SourceText(text), [
            { start: 0, end: text.length },
        ])
        expect(projection.text).toBe(`     \u2028   ${' '}`)
        expect(projectionViolations(text, projection)).toEqual([])
    })

    test('without owned ranges the projection is the source', () => {
        const text = 'export const base = "px-4 py-2"\nexport const n = 1\n'
        const projection = Projection.of(new SourceText(text), [])
        expect(projection.text).toBe(text)
        expect(projection.ranges).toEqual([])
    })

    test('overlapping, touching and empty ranges are united', () => {
        const projection = Projection.of(new SourceText('0123456789'), [
            { start: 5, end: 7 },
            { start: 1, end: 3 },
            { start: 2, end: 4 },
            { start: 4, end: 4 },
            { start: 7, end: 8 },
        ])
        expect(projection.ranges).toEqual([
            { start: 1, end: 4 },
            { start: 5, end: 8 },
        ])
        expect(projection.text).toBe('0   4   89')
    })

    test.each([
        ['backwards', { start: 3, end: 1 }],
        ['past the end', { start: 0, end: 99 }],
        ['negative', { start: -1, end: 2 }],
        ['inside a surrogate pair', { start: 2, end: 4 }],
    ])('a range %s is rejected', (_, range) => {
        expect(() =>
            Projection.of(new SourceText('a\u{1F3A8}\u{1F3A8}'), [range])
        ).toThrow(ProjectionError)
    })
})
