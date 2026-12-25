/**
 * TX1211 and TX1213 at the compiler (keys-and-merging §4.3, §4.7): the classes of one array value are checked per path
 * against the bundle's stylesheet order, which the session asks the host for in the prefetch; a later field that only
 * narrows an earlier one without certification removes it whole and says so (info). The pair rules themselves are
 * model's (`bundle_check.test.ts`); these tests prove where the compiler applies them and what it reports.
 */
import assert from 'node:assert/strict'
import { declarationCells, isBlocking } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { CLASS_NARROWABLE, CLASS_NARROWER } from './support/program.ts'
import { compileSources } from './support/sources.ts'

const cellsOf = (...properties: string[]): string[] =>
    properties.flatMap((property) =>
        declarationCells({ property, link: false })
    )

const PADDING = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']
const spacing = (n: number) => `calc(var(--spacing) * ${n})`

const facts = (narrowing: number) =>
    ({
        'p-4': {
            key: 'padding',
            cells: cellsOf('padding'),
            declarations: PADDING.map((side) => [side, spacing(4)] as const),
            order: 10,
        },
        'p-2': {
            key: 'padding',
            cells: cellsOf('padding'),
            declarations: PADDING.map((side) => [side, spacing(2)] as const),
            order: 9,
        },
        'pt-2': {
            key: 'padding',
            cells: cellsOf('paddingTop'),
            declarations: [['paddingTop', spacing(2)]],
            order: 20,
        },
        'place-items-center': {
            key: 'placeItems',
            cells: cellsOf('placeItems'),
            declarations: [
                ['alignItems', 'center'],
                ['justifyItems', 'center'],
            ],
            flags: narrowing === 0 ? 0 : CLASS_NARROWABLE,
            order: 30,
        },
        'items-start': {
            key: 'alignItems',
            cells: cellsOf('alignItems'),
            declarations: [['alignItems', 'flex-start']],
            flags: narrowing === 0 ? 0 : CLASS_NARROWER,
            order: 40,
        },
    }) as const

const FACADE = `import { tx } from '@tailwind-x/core'\n`

const compile = (body: string, narrowing = 1) =>
    compileSources({ 'app.ts': `${FACADE}${body}` }, facts(narrowing))

const located = (result: ReturnType<typeof compile>) =>
    result.program.diagnostics.map((diagnostic) => [
        diagnostic.code,
        diagnostic.location?.line,
    ])

describe('TX1211: a bundle sets a longhand twice', () => {
    test('two classes competing on padding collide, reported at the second, a blocking error', () => {
        const result = compile(
            `export const box = tx.style({\n    padding: ['p-4', 'p-2'],\n})\n`
        )
        assert.deepEqual(located(result), [['TX1211', 3]])
        const diagnostic = result.program.diagnostics[0]!
        assert.match(
            diagnostic.message,
            /^"p-4" and "p-2" both set padding\w+ in one array value/u
        )
        assert.equal(isBlocking(diagnostic), true)
        assert.deepEqual(result.bundles, [['p-4', 'p-2']])
    })

    test('a narrower class Tailwind orders later refines the shorthand; an earlier ! class cannot be refined', () => {
        assert.deepEqual(
            compile(
                `export const box = tx.style({ padding: ['p-4', 'pt-2'] })\n`
            ).codes,
            []
        )
        const unbeaten = compile(
            `export const box = tx.style({ padding: ['p-4!', 'pt-2'] })\n`
        )
        assert.deepEqual(unbeaten.codes, ['TX1211'])
        assert.match(
            unbeaten.program.diagnostics[0]!.message,
            /^"pt-2" narrows "p-4!" in one array value but cannot win the cascade/u
        )
    })

    test('classes at different paths are different assignments and never collide', () => {
        assert.deepEqual(
            compile(
                `export const box = tx.style({ padding: ['p-4', 'md:p-2'] })\n`
            ).codes,
            []
        )
    })

    test('only an array value is a bundle: separate writes are ordered and never collide', () => {
        const result = compile(
            `export const box = tx.style({ padding: 'p-4', $hover: { padding: 'p-2' } })\n`
        )
        assert.deepEqual(result.codes, [])
        assert.deepEqual(result.bundles, [])
    })
})

describe('TX1213: narrowing not certified', () => {
    const NARROWED = `export const row = tx.style({\n    placeItems: 'place-items-center',\n    alignItems: 'items-start',\n})\nexport const props = tx.props(row)\n`

    test('certified, the earlier class stays beside the later one and nothing is reported', () => {
        const result = compile(NARROWED)
        assert.deepEqual(result.codes, [])
        assert.match(
            result.out('app.ts'),
            /"className":"place-items-center items-start"/u
        )
    })

    test('not certified, the earlier class is removed whole, with an info note at the later field', () => {
        const result = compile(NARROWED, 0)
        assert.deepEqual(located(result), [['TX1213', 4]])
        const diagnostic = result.program.diagnostics[0]!
        assert.equal(isBlocking(diagnostic), false)
        assert.match(
            diagnostic.message,
            /^"items-start" only narrows "place-items-center", but your Tailwind's stylesheet order is not certified/u
        )
        assert.match(result.out('app.ts'), /"className":"items-start"/u)
    })

    test('a static tx.props fold notes it too, at the call, merging exactly as the runtime does', () => {
        const source = `const base = tx.style({ placeItems: 'place-items-center' })\nconst override = tx.style({ alignItems: 'items-start' })\nexport const props = tx.props(base, override)\n`
        const result = compile(source, 0)
        assert.deepEqual(located(result), [['TX1213', 4]])
        assert.match(result.out('app.ts'), /\(\{"className":"items-start"\}\)/u)
        assert.deepEqual(compile(source).codes, [])
    })
})

describe('TX1202: a class Tailwind parses but the entry does not emit', () => {
    test('is reported with the nearest catalogue class the host found; TX1201 stays for what is no utility', () => {
        const result = compileSources(
            {
                'app.ts': `${FACADE}export const box = tx.style({ padding: ['p-4', 'p-banana'], margin: 'zz-1' })\n`,
            },
            {
                ...facts(1),
                'p-banana': {
                    key: 'unavailable',
                    cells: [],
                    nearest: [{ candidate: 'p-4', key: 'padding' }],
                },
            }
        )
        assert.deepEqual(result.codes, ['TX1202', 'TX1201'])
        const diagnostic = result.program.diagnostics[0]!
        assert.match(
            diagnostic.message,
            /^"p-banana" is not in your Tailwind's catalog: .*Did you mean "p-4"\?$/u
        )
        assert.equal(diagnostic.suggestedResolution, 'p-4')
    })
})
