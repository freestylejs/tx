/**
 * Spreads in the IR: `...value` in a style object is a `spread` entry at its place, holding a reference for the
 * compiler to resolve (a style written as an object, or TX1002). A module-scope object, `as const` or not, is a
 * run-time value like any other: the analysis keeps no binding for it. The compiler decides what a spread may name.
 */
import { describe, expect, test } from 'vitest'
import { analyze, callOf, codes, FACADE, problems, slice } from './support.ts'

describe('spreads', () => {
    test('a spread is an entry at its place, in source order, at the root and under a variant', () => {
        const text = `${FACADE}const part = tx.style({ cursor: 'cursor-pointer' })
const s = tx.style({ display: 'flex', ...part, $hover: { ...part } })
`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const style = callOf(analysis, 1, 'style').style
        expect(style.entries.map((entry) => entry.kind)).toEqual([
            'write',
            'spread',
            'variant',
        ])
        const spread = style.entries[1]!
        expect(spread.kind === 'spread' && spread.value).toMatchObject({
            kind: 'local',
            name: 'part',
        })
        expect(slice(text, spread.range)).toBe('...part')
        const nested = style.entries[2]!
        expect(nested.kind === 'variant' && nested.style.entries[0]?.kind).toBe(
            'spread'
        )
    })

    test('an imported style and a tx.create member are references', () => {
        const analysis = analyze(`${FACADE}import { part } from './part.ts'
const sheet = tx.create({ base: { cursor: 'cursor-pointer' } })
const s = tx.style({ ...part, ...sheet.base })
`)
        const [imported, member] = callOf(analysis, 1, 'style').style.entries
        expect(imported?.kind === 'spread' && imported.value.kind).toBe(
            'import'
        )
        expect(member?.kind === 'spread' && member.value.kind).toBe('member')
    })

    test('an `as const` object is no binding: a run-time value like a plain object', () => {
        const analysis =
            analyze(`${FACADE}const base = { padding: 'p-2' } as const
const loose = { padding: 'p-2' }
`)
        const names = analysis.bindings.map((binding) => binding.name)
        expect(names).not.toContain('base')
        expect(names).not.toContain('loose')
    })

    test('tx.fragment is no method of tx (TX1006)', () => {
        const analysis = analyze(
            `${FACADE}const part = tx.fragment({ cursor: 'cursor-pointer' })\n`
        )
        expect(problems(analysis)).toEqual([
            expect.stringMatching(/^TX1006 tx has no method fragment$/u),
        ])
    })

    test('tx.create names each style: a spread in the sheet is TX1002', () => {
        const analysis = analyze(
            `${FACADE}const part = tx.style({})\nconst s = tx.create({ ...part })\n`
        )
        expect(codes(analysis)).toEqual(['TX1002'])
        expect(analysis.diagnostics[0]?.suggestedResolution).toMatch(
            /spread a style inside one of them/u
        )
    })

    test('a style is written in place: tx.style(name) and a create member written as a name are TX1001, fixed by a spread', () => {
        const analysis =
            analyze(`${FACADE}const part = tx.style({ cursor: 'cursor-pointer' })
const copy = tx.style(part)
const sheet = tx.create({ root: part })
`)
        expect(codes(analysis)).toEqual(['TX1001', 'TX1001'])
        const fixes = analysis.diagnostics.map(
            (diagnostic) => diagnostic.suggestedResolution
        )
        expect(fixes[0]).toMatch(/tx\.style\(\{ \.\.\.base, … \}\)/u)
        expect(fixes[1]).toMatch(/root: \{ \.\.\.base \}/u)
    })
})
