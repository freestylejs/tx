/**
 * Spreads (styling guide "Sharing styles", keys-and-merging §4.6): a style written as an object — `tx.style`, a
 * `tx.create` member, `contract.style` — spread into another gives the entries it was written with at the spread's
 * place, under the spread's path; a later key replaces theirs. Any other value spread is TX1002. Real sources through
 * the frontend, then the compiler, with a fact table standing for the host.
 */
import assert from 'node:assert/strict'
import { declarationCells } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { compileSources } from './support/sources.ts'

const cellsOf = (...properties: string[]): string[] =>
    properties.flatMap((property) =>
        declarationCells({ property, link: false })
    )

const FACTS = {
    'cursor-pointer': { key: 'cursor', cells: cellsOf('cursor') },
    'cursor-default': { key: 'cursor', cells: cellsOf('cursor') },
    'opacity-90': { key: 'opacity', cells: cellsOf('opacity') },
    'opacity-50': { key: 'opacity', cells: cellsOf('opacity') },
    'inline-flex': { key: 'display', cells: cellsOf('display') },
    'p-2': { key: 'padding', cells: cellsOf('padding') },
    'text-blue-600': { key: 'color', cells: cellsOf('color') },
} as const

const compile = (sources: Readonly<Record<string, string>>) =>
    compileSources(sources, FACTS)

const FACADE = "import { tx } from '@tailwind-x/core'\n"

const PART = `const part = tx.style({
    cursor: 'cursor-pointer',
    $hover: { opacity: 'opacity-90' },
})
`

/** The class string `name` folds to in `file`'s compiled text. */
const folded = (out: string, name: string): string | undefined =>
    new RegExp(`${name} = "([^"]*)"`, 'u').exec(out)?.[1]

describe('a style written as an object spreads into another', () => {
    test('a spread gives the style’s written entries at its place; the spread style is a style itself', () => {
        const { codes, out } = compile({
            'a.ts': `${FACADE}${PART}
const button = tx.style({ ...part, display: 'inline-flex' })
export const shared = tx.className(part)
export const out = tx.className(button)
`,
        })
        assert.deepEqual(codes, [])
        assert.equal(
            folded(out('a.ts'), 'out'),
            'cursor-pointer hover:opacity-90 inline-flex'
        )
        assert.equal(
            folded(out('a.ts'), 'shared'),
            'cursor-pointer hover:opacity-90'
        )
        assert.doesNotMatch(out('a.ts'), /\btx\.|tailwind-x/u)
    })

    test('a key written after the spread replaces the spread style’s, and no TX1212 or TX1213 is reported for it', () => {
        const { codes, out } = compile({
            'a.ts': `${FACADE}${PART}
const quiet = tx.style({ ...part, cursor: 'cursor-default' })
export const out = tx.className(quiet)
`,
        })
        assert.deepEqual(codes, [])
        assert.equal(
            folded(out('a.ts'), 'out'),
            'hover:opacity-90 cursor-default'
        )
    })

    test('spread under a variant, the style’s classes take that path, and the prefetch asks for them', () => {
        const { codes, prefetched, out } = compile({
            'a.ts': `${FACADE}${PART}
const wide = tx.style({ $md: { ...part } })
export const out = tx.className(wide)
`,
        })
        assert.deepEqual(codes, [])
        assert.ok(prefetched.includes('md:cursor-pointer'))
        assert.ok(prefetched.includes('md:hover:opacity-90'))
        assert.equal(
            folded(out('a.ts'), 'out'),
            'md:cursor-pointer md:hover:opacity-90'
        )
    })

    test('a spread equals the same object written in place, at the root and under nested variants', () => {
        const { codes, out } = compile({
            'a.ts': `${FACADE}${PART}
const spread = tx.style({ ...part, $md: { ...part, $hover: { opacity: 'opacity-50' } }, padding: 'p-2' })
const inline = tx.style({
    cursor: 'cursor-pointer',
    $hover: { opacity: 'opacity-90' },
    $md: { cursor: 'cursor-pointer', $hover: { opacity: 'opacity-50' } },
    padding: 'p-2',
})
export const fromSpread = tx.className(spread)
export const fromInline = tx.className(inline)
`,
        })
        assert.deepEqual(codes, [])
        const text = out('a.ts')
        assert.ok(folded(text, 'fromSpread'))
        assert.equal(folded(text, 'fromSpread'), folded(text, 'fromInline'))
    })

    test('a tx.create member and a contract value spread like a tx.style; a member may spread another style', () => {
        const { codes, out } = compile({
            'a.ts': `${FACADE}${PART}
const sheet = tx.create({ base: { ...part }, card: { color: 'text-blue-600' } })
const control = tx.defineStyleContract('Spread.control', { keys: ['cursor', 'opacity', 'display'] })
const pointer = control.style({ cursor: 'cursor-default' })
const fromMember = tx.style({ ...sheet.base, ...sheet.card, display: 'inline-flex' })
const fromContract = tx.style({ ...pointer, display: 'inline-flex' })
const contracted = control.style({ ...part, display: 'inline-flex' })
export const member = tx.className(fromMember)
export const value = tx.className(fromContract)
export const certified = tx.className(contracted)
`,
        })
        assert.deepEqual(codes, [])
        const text = out('a.ts')
        assert.equal(
            folded(text, 'member'),
            'cursor-pointer hover:opacity-90 text-blue-600 inline-flex'
        )
        assert.equal(folded(text, 'value'), 'cursor-default inline-flex')
        assert.equal(
            folded(text, 'certified'),
            'cursor-pointer hover:opacity-90 inline-flex'
        )
    })

    test('a spread into a contract value is admitted by the contract’s keys, and refused at the spread', () => {
        const { program } = compile({
            'a.ts': `${FACADE}${PART}
const narrow = tx.defineStyleContract('Spread.narrow', { keys: ['cursor'] })
export const value = narrow.style({ ...part })
`,
        })
        const refused = program.diagnostics.filter(
            (diagnostic) => diagnostic.code === 'TX1301'
        )
        assert.equal(refused.length, 1)
        // Line 8 is the contract value's `...part`; `part` itself (lines 2-5) is a valid style.
        assert.deepEqual(
            [refused[0]!.location?.line, refused[0]!.location?.column],
            [8, 37]
        )
        assert.match(
            refused[0]!.message,
            /^Contract Spread\.narrow does not allow opacity: "hover:opacity-90" sets it\. It comes from the style spread here\.$/u
        )
    })

    test('a shared style of another module, spread into two contract values: each refusal is at its spread', () => {
        const { program } = compile({
            'part.ts': `${FACADE}export ${PART}`,
            'use.ts': `${FACADE}import { part } from './part.ts'
const narrow = tx.defineStyleContract('Spread.narrow', { keys: ['cursor'] })
export const one = narrow.style({ ...part, cursor: 'cursor-default' })
export const two = narrow.style({ ...part })
`,
        })
        assert.deepEqual(
            program.diagnostics.map((diagnostic) => [
                diagnostic.code,
                diagnostic.location?.file,
                diagnostic.location?.line,
            ]),
            [
                ['TX1301', 'use.ts', 4],
                ['TX1301', 'use.ts', 5],
            ]
        )
    })

    test('an imported style: its mistakes are reported once, in its own module, however often it is spread', () => {
        const { program, out } = compile({
            'part.ts': `${FACADE}export const part = tx.style({ cursor: 'cursor-pointer', color: 'opacity-90' })
`,
            'use.ts': `${FACADE}import { part } from './part.ts'
const one = tx.style({ ...part, display: 'inline-flex' })
const two = tx.style({ ...part, color: 'text-blue-600' })
export const out = tx.className(one, two)
`,
        })
        const wrong = program.diagnostics.filter((d) => d.code === 'TX1203')
        assert.equal(wrong.length, 1)
        assert.equal(wrong[0]!.location?.file, 'part.ts')
        assert.equal(wrong[0]!.location?.line, 2)
        assert.equal(
            folded(out('use.ts'), 'out'),
            'inline-flex cursor-pointer text-blue-600'
        )
    })

    test('a mistake met where the style is declared and again where it is spread under a variant is reported once', () => {
        const { codes } = compile({
            'a.ts': `${FACADE}const part = tx.style({ color: 'opacity-90' })
const s = tx.style({ $md: { ...part } })
export const out = tx.className(s)
`,
        })
        assert.deepEqual(codes, ['TX1203'])
    })

    test('styles that spread each other are a cycle (TX1005), not a hang', () => {
        const { codes } = compile({
            'a.ts': `${FACADE}export const a = tx.style({ ...b, cursor: 'cursor-pointer' })
export const b = tx.style({ ...a })
const s = tx.style({ ...a })
export const out = tx.className(s)
`,
        })
        assert.ok(codes.includes('TX1005'))
    })
})

describe('refused spreads: TX1002 names the value and the remedy', () => {
    const refusals = (body: string) =>
        compile({ 'a.ts': `${FACADE}${PART}${body}` }).program.diagnostics.map(
            (diagnostic) => [diagnostic.code, diagnostic.message] as const
        )

    test('a tx.compose() result, a recipe call, a whole tx.create() result', () => {
        const found =
            refusals(`const button = tx.style({ display: 'inline-flex' })
const both = tx.compose(part, button)
const chip = tx.recipe({ base: part, variants: { tone: { quiet: button } } })
const sheet = tx.create({ root: { display: 'inline-flex' } })
const one = tx.style({ ...both })
const two = tx.style({ ...chip({ tone: 'quiet' }) })
const three = tx.style({ ...sheet })
export const out = tx.className(one, two, three)
`)
        assert.deepEqual(
            found.map(([code]) => code),
            ['TX1002', 'TX1002', 'TX1002']
        )
        assert.match(found[0]![1], /^A tx\.compose\(\) result is not spread/u)
        assert.match(found[1]![1], /^A recipe call is not spread/u)
        assert.match(
            found[2]![1],
            /spread one of its styles, \.\.\.styles\.card/u
        )
        assert.match(found[0]![1], /tx\.props\(a, b\) or tx\.compose\(a, b\)/u)
    })

    test('an `as const` object, a plain object, a run-time value and a package’s value', () => {
        const found = refusals(`import { card } from '@acme/ui'
const base = { padding: 'p-2' } as const
const loose = { padding: 'p-2' }
const picked = [part][0]
const one = tx.style({ ...base })
const two = tx.style({ ...loose })
const three = tx.style({ ...picked })
const four = tx.style({ ...card })
export const out = tx.className(one, two, three, four)
`)
        assert.deepEqual(
            found.map(([code]) => code),
            ['TX1002', 'TX1002', 'TX1002', 'TX1002']
        )
        for (const [, message] of found.slice(0, 3))
            assert.match(
                message,
                /^The spread value is a plain object \(as const or not\) or a run-time value, not a style written as an object: write it with tx\.style\(\{ … \}\) and spread that/u
            )
        assert.match(
            found[3]![1],
            /^A value imported from "@acme\/ui" is not spread: only a style written in this project is, so combine a package's style with tx\.props/u
        )
    })

    test('the `as const` object itself is user code: it stays as written', () => {
        const { out } = compile({
            'a.ts': `${FACADE}const base = { padding: 'p-2' } as const
const s = tx.style({ padding: 'p-2' })
export const out = tx.className(s)
export { base }
`,
        })
        assert.match(out('a.ts'), /const base = \{ padding: 'p-2' \} as const/u)
    })
})
