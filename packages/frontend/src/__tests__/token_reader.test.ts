/**
 * `tx.defineTokens()` (tokens-and-themes guide "Token Contracts define shape, not values"): the tree reads to
 * `TokenGroup`s with ranges, number keys as their decimal text; each shape error is reported at its range from the
 * file alone. Token references in styles and `tx.member` read as `ref` / `member` items.
 */
import { describe, expect, test } from 'vitest'
import type {
    TokenGroup,
    TokenLeaf,
    ValueNode,
} from '../analysis/module_analysis.ts'
import {
    analyze,
    callOf,
    codes,
    FACADE,
    problems,
    slice,
} from '../analysis/__tests__/support.ts'

const TOKENS = `${FACADE}export const tokens = tx.defineTokens({
    color: {
        palette: { brand: { 500: tx.token(), 0.5: tx.token() } },
        'on-accent': tx.token({ description: 'Text on accent', deprecated: false }),
    },
    breakpoint: { md: tx.token({ override: 'tailwind-default' }) },
})
`

/** `name → leaf | {group}` of a group, for reading the shape at a glance. */
function shape(group: TokenGroup): unknown {
    return Object.fromEntries(
        group.entries.map((entry) => [
            entry.name.value,
            entry.value.kind === 'group'
                ? shape(entry.value)
                : entry.value.override
                  ? 'override'
                  : 'token',
        ])
    )
}

/** A reference's path from its root name. */
function path(value: ValueNode): string {
    if (value.kind === 'member') return `${path(value.object)}.${value.name}`
    if (value.kind === 'local') return value.name
    if (value.kind === 'import') return `import:${value.name}`
    return value.kind
}

describe('tx.defineTokens()', () => {
    test('groups and leaves in source order, number keys as decimal text, override metadata', () => {
        const analysis = analyze(TOKENS)
        expect(codes(analysis)).toEqual([])
        const call = callOf(analysis, 0, 'defineTokens')
        expect(call.declaration).toBe('tokens')
        expect(shape(call.groups!)).toEqual({
            color: {
                palette: { brand: { '500': 'token', '0.5': 'token' } },
                'on-accent': 'token',
            },
            breakpoint: { md: 'override' },
        })
        const color = call.groups!.entries[0]!
        const palette = (color.value as TokenGroup).entries[0]!
        const brand = (palette.value as TokenGroup).entries[0]!
        const leaf = (brand.value as TokenGroup).entries[0]!
        expect(slice(TOKENS, leaf.name.range)).toBe('500')
        expect(slice(TOKENS, (leaf.value as TokenLeaf).range)).toBe(
            'tx.token()'
        )
        expect(slice(TOKENS, leaf.range)).toBe('500: tx.token()')
        const quoted = (color.value as TokenGroup).entries[1]!
        expect(slice(TOKENS, quoted.name.range)).toBe('on-accent')
        expect(slice(TOKENS, call.groups!.range)).toMatch(/^\{\n {4}color/u)
        // The whole call is owned; the leaves inside it are not calls of their own.
        expect(analysis.calls).toHaveLength(1)
        expect(analysis.owned).toEqual([call.range])
    })

    test.each([
        [
            'the tree passed by name',
            'const tree = {}\nexport const tokens = tx.defineTokens(tree)\n',
            'TX1001',
            'tx.defineTokens(tree)',
        ],
        [
            'a namespace holding a value',
            'export const tokens = tx.defineTokens({ color: tx.token() })\n',
            'TX1251',
            'tx.token()',
        ],
        [
            'an empty tree',
            'export const tokens = tx.defineTokens({})\n',
            'TX1252',
            '{}',
        ],
        [
            'an empty group',
            'export const tokens = tx.defineTokens({ color: { brand: {} } })\n',
            'TX1252',
            '{}',
        ],
        [
            'a computed name',
            "const k = 'brand'\nexport const tokens = tx.defineTokens({ color: { [k]: tx.token() } })\n",
            'TX1004',
            '[k]: tx.token()',
        ],
        [
            'a spread',
            'const more = {}\nexport const tokens = tx.defineTokens({ color: { ...more } })\n',
            'TX1004',
            '...more',
        ],
        [
            'a value in place of tx.token()',
            "export const tokens = tx.defineTokens({ color: { brand: '#fff' } })\n",
            'TX1001',
            "'#fff'",
        ],
        [
            'an unknown metadata key',
            "export const tokens = tx.defineTokens({ color: { brand: tx.token({ group: 'x' }) } })\n",
            'TX1001',
            'group',
        ],
        [
            'metadata not written in place',
            'const meta = {}\nexport const tokens = tx.defineTokens({ color: { brand: tx.token(meta) } })\n',
            'TX1001',
            'tx.token(meta)',
        ],
        [
            'another override',
            "export const tokens = tx.defineTokens({ color: { brand: tx.token({ override: 'theme' }) } })\n",
            'TX1264',
            "'theme'",
        ],
    ])(
        '%s: one diagnostic at its range; the tree is not readable',
        (_name, body, code, at) => {
            const text = `${FACADE}${body}`
            const analysis = analyze(text)
            expect(codes(analysis)).toEqual([code])
            const range = analysis.diagnostics[0]!.details!.range as [
                number,
                number,
            ]
            expect(slice(text, range)).toBe(at)
            const call = analysis.calls.find(
                (item) => item.method === 'defineTokens'
            )
            expect(call?.method === 'defineTokens' && call.groups).toBeNull()
        }
    )

    test('declared anywhere but a top-level const is TX1003', () => {
        expect(
            codes(
                analyze(
                    `${FACADE}export function f() {\n    return tx.defineTokens({ color: { a: tx.token() } })\n}\n`
                )
            )
        ).toEqual(['TX1003'])
    })

    test('tx.token() outside a tree is TX1003; inside a style it is the style’s TX1001, once', () => {
        expect(
            problems(analyze(`${FACADE}export const t = tx.token()\n`))
        ).toEqual(['TX1003 tx.token() is a leaf of a tx.defineTokens() tree'])
        expect(
            codes(
                analyze(
                    `${FACADE}export const s = tx.style({ padding: [tx.token()] })\n`
                )
            )
        ).toEqual(['TX1001'])
    })
})

describe('token references in styles', () => {
    test('a token path, string element access and tx.member read as ref and member items', () => {
        const text = `${TOKENS}export const card = tx.style({
    backgroundColor: tokens.color.palette.brand,
    color: tokens.color['on-accent'],
    padding: tx.member('paddingInline', tokens.breakpoint.md),
})
`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const style = callOf(analysis, 1, 'style').style
        const items = style.entries.map((entry) =>
            entry.kind === 'write' ? entry.value.values[0]! : undefined
        )
        expect(
            items.map((item) =>
                item?.kind === 'ref'
                    ? `ref ${path(item.ref)}`
                    : item?.kind === 'member'
                      ? `member ${item.property.value} ${path(item.ref)}`
                      : item?.kind
            )
        ).toEqual([
            'ref tokens.color.palette.brand',
            'ref tokens.color.on-accent',
            'member paddingInline tokens.breakpoint.md',
        ])
        expect(slice(text, items[1]!.range)).toBe("tokens.color['on-accent']")
    })

    // A number step reads as its decimal text, as a token tree's number key does (`brand[500]` is `brand["500"]`).
    test('numeric element access reads as a ref, in a key and in tx.member', () => {
        const text = `${TOKENS}export const card = tx.style({
    backgroundColor: tokens.color.palette.brand[500],
    padding: tx.member('paddingInline', tokens.color.palette.brand[0.5]),
})
`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const style = callOf(analysis, 1, 'style').style
        const first = style.entries[0]
        expect(
            first?.kind === 'write' && first.value.values[0]?.kind === 'ref'
                ? path(first.value.values[0].ref)
                : undefined
        ).toBe('tokens.color.palette.brand.500')
    })
})
