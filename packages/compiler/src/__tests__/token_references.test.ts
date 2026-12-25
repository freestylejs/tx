/**
 * Tokens under keys (keys-and-merging §5): `backgroundColor: tokens.color.brand` becomes the class of the root of
 * the key that takes the token's namespace and whose class has the key, chosen by `tokenQualifies` + `widestRoot`
 * among the candidates the prefetch asked. Real sources through the frontend, the theme pass, both prefetch rounds and
 * the compiler, with a fact table standing for the host; the residuals executed with the real runtime.
 */
import assert from 'node:assert/strict'
import { declarationCells } from '@tailwind-x/model'
import { className } from '@tailwind-x/runtime/merge'
import { describe, test } from 'vitest'
import { execute } from './support/execute.ts'
import type { FactSpec } from './support/program.ts'
import { compileSources } from './support/sources.ts'

const cellsOf = (...properties: string[]): string[] =>
    properties.flatMap((property) =>
        declarationCells({ property, link: false })
    )

const FACADE = `import { tx } from '@tailwind-x/core'\n`

const TOKENS = `${FACADE}export const tokens = tx.defineTokens({
  color: { brand: tx.token(), palette: { brand: { 500: tx.token() } } },
  text: { hero: tx.token() },
  spacing: { gutter: tx.token(), edge: tx.token() },
})
export const theme = tx.createTheme(tokens, {
  color: { brand: ['#2563eb', '#60a5fa'], palette: { brand: { 500: '#3b82f6' } } },
  text: { hero: '3rem' },
  spacing: { gutter: '1rem', edge: '2px' },
})
`

/** Token classes as Tailwind would answer for them: `bg-*`, `text-*` both colors and sizes, rings and shadows. */
const FACTS: Readonly<Record<string, FactSpec>> = {
    'bg-brand': { key: 'backgroundColor', cells: cellsOf('backgroundColor') },
    'bg-palette-brand-500': {
        key: 'backgroundColor',
        cells: cellsOf('backgroundColor'),
    },
    'text-brand': { key: 'color', cells: cellsOf('color') },
    // Its line-height is a certified default (keys-and-merging §3.4), no cell: fontSize admits it.
    'text-hero': { key: 'fontSize', cells: cellsOf('fontSize') },
    'border-brand': { key: 'borderColor', cells: cellsOf('borderColor') },
    'p-gutter': { key: 'padding', cells: cellsOf('padding') },
    'px-gutter': { key: 'padding', cells: cellsOf('paddingInline') },
    'py-gutter': { key: 'padding', cells: cellsOf('paddingBlock') },
    // No p-edge: only the two axes take the token, and neither covers the other.
    'px-edge': { key: 'padding', cells: cellsOf('paddingInline') },
    'py-edge': { key: 'padding', cells: cellsOf('paddingBlock') },
    'w-gutter': { key: 'width', cells: cellsOf('width') },
    'size-gutter': {
        key: 'width',
        cells: cellsOf('height', 'width'),
        properties: ['width', 'height'],
    },
}

/** The fact table reads a prefix as Tailwind's parser does, before the base class, so its rows stay unprefixed. */
function compile(style: string, options: { prefix?: string | null } = {}) {
    const facts = FACTS
    return compileSources(
        {
            'tokens.ts': TOKENS,
            'a.ts': `${FACADE}import { tokens } from './tokens.ts'\n${style}`,
        },
        facts,
        options
    )
}

const classesOf = (out: string, name: string): string =>
    className(
        execute(out.replace(/^import \{ tokens \}.*$/mu, ''))[name] as never
    )

describe('a token under a key', () => {
    test("becomes the class of the key's root that takes its namespace, at every variant path", () => {
        const compiled = compile(
            `export const card = tx.style({ backgroundColor: tokens.color.brand, $hover: { backgroundColor: tokens.color.palette.brand[500] } })\n`
        )
        assert.deepEqual(compiled.allCodes, [])
        assert.equal(
            classesOf(compiled.out('a.ts'), 'card'),
            'bg-brand hover:bg-palette-brand-500'
        )
        assert.ok(compiled.prefetched.includes('bg-brand'))
        assert.ok(compiled.prefetched.includes('hover:bg-palette-brand-500'))
    })

    test('one root, two namespaces: text-* is a color under color and a size under fontSize', () => {
        const compiled = compile(
            `export const title = tx.style({ color: tokens.color.brand, fontSize: tokens.text.hero })\n`
        )
        assert.deepEqual(compiled.allCodes, [])
        assert.equal(
            classesOf(compiled.out('a.ts'), 'title'),
            'text-brand text-hero'
        )
    })

    test('the widest qualifying root wins: p-* over px-* and py-* under padding', () => {
        const compiled = compile(
            `export const box = tx.style({ padding: tokens.spacing.gutter, width: tokens.spacing.gutter })\n`
        )
        assert.deepEqual(compiled.allCodes, [])
        // size-* also sets height: width alone refuses it.
        assert.equal(
            classesOf(compiled.out('a.ts'), 'box'),
            'p-gutter w-gutter'
        )
    })

    test('tx.member aims a token at one direction', () => {
        const compiled = compile(
            `export const box = tx.style({ padding: tx.member('paddingInline', tokens.spacing.gutter) })\n`
        )
        assert.deepEqual(compiled.allCodes, [])
        assert.equal(classesOf(compiled.out('a.ts'), 'box'), 'px-gutter')
    })

    test('a token in a bundle with classes keeps its place', () => {
        const compiled = compile(
            `export const card = tx.style({ backgroundColor: [tokens.color.brand, 'hover:bg-brand'] })\n`
        )
        assert.deepEqual(compiled.allCodes, [])
        assert.deepEqual(compiled.bundles, [['bg-brand', 'hover:bg-brand']])
    })

    test('under a theme prefix the class carries it first', () => {
        const compiled = compile(
            `export const card = tx.style({ backgroundColor: tokens.color.brand, $md: { color: tokens.color.brand } })\n`,
            { prefix: 'tw' }
        )
        assert.deepEqual(compiled.allCodes, [])
        assert.equal(
            classesOf(compiled.out('a.ts'), 'card'),
            'tw:bg-brand tw:md:text-brand'
        )
    })
})

describe('token reference problems', () => {
    test('TX1263: no root of the key takes the namespace, with the reason', () => {
        const compiled = compile(
            `export const box = tx.style({ padding: tokens.color.brand })\n`
        )
        assert.deepEqual(compiled.allCodes, ['TX1263'])
        assert.match(
            compiled.program.diagnostics[0]!.message,
            /No utility of padding carries --color-brand: no root of padding takes --color/u
        )
    })

    test('TX1263: several roots qualify and none covers the others', () => {
        const compiled = compile(
            `export const box = tx.style({ padding: tokens.spacing.edge })\n`
        )
        assert.deepEqual(compiled.allCodes, ['TX1263'])
        assert.match(
            compiled.program.diagnostics[0]!.message,
            /No utility of padding carries --spacing-edge: roots tried: p, px, py/u
        )
    })

    test('TX1203: tx.member names a property that is no direction of the key', () => {
        const compiled = compile(
            `export const box = tx.style({ padding: tx.member('marginInline', tokens.spacing.gutter) })\n`
        )
        assert.deepEqual(compiled.allCodes, ['TX1203'])
    })

    test('TX1004: an unknown token path, with the nearest one', () => {
        const compiled = compile(
            `export const box = tx.style({ backgroundColor: tokens.color.brnd })\n`
        )
        assert.deepEqual(compiled.allCodes, ['TX1004'])
        assert.match(
            compiled.program.diagnostics[0]!.message,
            /did you mean color\.brand\?/u
        )
    })

    test('TX1006: a group is no token', () => {
        const compiled = compile(
            `export const box = tx.style({ backgroundColor: tokens.color.palette })\n`
        )
        assert.deepEqual(compiled.allCodes, ['TX1006'])
    })

    test('a token passed where a style goes is TX1006', () => {
        const compiled = compile(
            `export const cls = tx.className(tokens.color.brand)\n`
        )
        assert.deepEqual(compiled.allCodes, ['TX1006'])
    })
})
