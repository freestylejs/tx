import { describe, expect, test } from 'vitest'
import { OxcSourceParser, SourceText, sourceLanguage } from '../index.ts'

const parse = (fileName: string, text: string) =>
    new OxcSourceParser().parse(fileName, new SourceText(text))

describe('OxcSourceParser', () => {
    test('a valid module parses to a program with its comments', () => {
        const outcome = parse(
            '/a.tsx',
            '// note\nimport { tx } from "@tailwind-x/core"\nexport const v = <div className="p-4" />\n'
        )
        expect(outcome.ok).toBe(true)
        if (!outcome.ok) return
        expect(outcome.language).toBe('tsx')
        expect(outcome.program.body).toHaveLength(2)
        expect(outcome.comments.map((comment) => comment.value)).toEqual([
            ' note',
        ])
    })

    test.each([
        ['a syntax error', '/a.ts', 'const a = ;'],
        ['an unterminated string', '/a.ts', 'const a = "x\n'],
        ['a redeclared binding (semantic)', '/a.ts', 'let a = 1; let a = 2;'],
        ['a const without initializer (semantic)', '/a.ts', 'const a;'],
        ['JSX in a .ts file', '/a.ts', 'const v = <div />;'],
        [
            'a break outside a loop (semantic)',
            '/a.ts',
            'export const a = 1; break;',
        ],
        ['an unknown extension', '/a.css', '.a { color: red }'],
    ])(
        'fails closed on %s: no program, issues with ranges',
        (_, fileName, text) => {
            const outcome = parse(fileName, text)
            expect(outcome.ok).toBe(false)
            if (outcome.ok) return
            expect(outcome.issues.length).toBeGreaterThan(0)
            for (const issue of outcome.issues)
                expect(issue.message.length).toBeGreaterThan(0)
        }
    )

    test('an issue range is in both coordinate systems', () => {
        const outcome = parse('/a.ts', 'const 한 = "\u{1F3A8}";\nconst b = ;')
        expect(outcome.ok).toBe(false)
        if (outcome.ok) return
        const range = outcome.issues[0]!.range!
        expect(range.line).toBe(2)
        expect(range.startByte).toBe(outcome.source.byteOffset(range.start))
    })

    test('languages follow the file name', () => {
        expect(
            [
                'a.ts',
                'a.mts',
                'a.cts',
                'a.tsx',
                'a.js',
                'a.mjs',
                'a.cjs',
                'a.jsx',
                'a.d.ts',
                'a.vue',
            ].map(sourceLanguage)
        ).toEqual([
            'ts',
            'ts',
            'ts',
            'tsx',
            'js',
            'js',
            'js',
            'jsx',
            'dts',
            undefined,
        ])
    })
})
