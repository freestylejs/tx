/**
 * The fixes a style's diagnostics name: the nearest variant (TX1101), the nearest member of a `tx.create()` result
 * (TX1006), the class of the written key in the author's spelling (TX1202), the key of each class of a string that holds
 * several (TX1201), and the raw form of a class no generated type lists (TX1214). The facts stand for the host's answers.
 */
import assert from 'node:assert/strict'
import { isBlocking, type TxDiagnostic } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import type { FactSpec } from './support/program.ts'
import { type CompileOptions, compileSources } from './support/sources.ts'

const FACADE = `import { tx } from '@tailwind-x/core'\n`

const FACTS: Readonly<Record<string, FactSpec>> = {
    'p-4': { key: 'padding', cells: ['paddingTop'] },
    'p-4.': {
        key: 'unavailable',
        cells: [],
        nearest: [
            { candidate: 'p-4', key: 'padding' },
            { candidate: 'pe-4', key: 'paddingInline' },
        ],
    },
    'm-2': { key: 'margin', cells: ['marginTop'], properties: ['margin'] },
    group: { key: 'marker', cells: [] },
    '[--gap:1px]': { key: 'utilities', cells: ['--gap'] },
    'filter-haze': { key: 'filter', cells: ['filter'], unlisted: true },
    'w-13': { key: 'width', cells: ['width'] },
}

function diagnose(
    source: string,
    facts: Readonly<Record<string, FactSpec>> = FACTS,
    options: CompileOptions = {}
): readonly TxDiagnostic[] {
    return compileSources({ 'app.ts': source }, facts, options).program
        .diagnostics
}

const at = (diagnostic: TxDiagnostic) =>
    `${diagnostic.code} ${diagnostic.location!.line}:${diagnostic.location!.column}`

describe('TX1101: the nearest variant', () => {
    test('a typo names the variant; a name near none names none', () => {
        const [typo, far] = diagnose(
            `${FACADE}export const s = tx.style({ $hovr: { padding: 'p-4' }, $containerQuery: { padding: 'p-4' } })\n`
        )
        assert.equal(at(typo!), 'TX1101 2:30')
        assert.equal(typo!.suggestedResolution, 'Did you mean $hover?')
        assert.equal(far!.code, 'TX1101')
        assert.equal(far!.suggestedResolution, undefined)
    })
})

describe('TX1006: the nearest member of a sheet', () => {
    const SHEET = `${FACADE}const s = tx.create({ one: { margin: 'm-2' }, title: { padding: 'p-4' } })\n`

    test('the member is located, and the fix reads the nearest one, at a use, in a recipe and in a spread', () => {
        const found = diagnose(
            `${SHEET}export const a = () => tx.className(s.titel)
export const b = tx.recipe({ base: s['titel'], variants: {} })
export const c = tx.style({ ...s.titel })
const alias = s.titel
export const d = tx.props(alias)
`
        )
        assert.deepEqual(found.map(at), [
            'TX1006 3:39',
            'TX1006 4:38',
            'TX1006 5:34',
            'TX1006 6:17',
        ])
        for (const diagnostic of found)
            assert.equal(
                diagnostic.suggestedResolution,
                'Did you mean s.title?'
            )
        assert.equal(
            found[0]!.message,
            'Not a style: the styles have no member "titel".'
        )
    })

    test('a name near no member is located without a fix', () => {
        const [far] = diagnose(
            `${SHEET}export const a = tx.className(s.banner)\n`
        )
        assert.equal(at(far!), 'TX1006 3:33')
        assert.equal(far!.suggestedResolution, undefined)
    })

    test("the fix keeps the importing module's own name of the sheet", () => {
        const result = compileSources(
            {
                'sheet.ts': `${FACADE}export const s = tx.create({ title: { padding: 'p-4' }, 'sub-title': { padding: 'p-4' } })\n`,
                'app.ts': `${FACADE}import { s as card } from './sheet.ts'
import * as sheets from './sheet.ts'
export const a = tx.className(card.titel)
export const b = tx.className(sheets.s.titel)
export const c = tx.className(card['sub-titel'])
`,
            },
            FACTS
        )
        assert.deepEqual(
            result.program.diagnostics.map((item) => [
                at(item),
                item.suggestedResolution,
            ]),
            [
                ['TX1006 4:36', 'Did you mean card.title?'],
                ['TX1006 5:40', 'Did you mean sheets.s.title?'],
                ['TX1006 6:36', 'Did you mean card["sub-title"]?'],
            ]
        )
    })
})

describe("TX1202: the class of the written key, in the author's spelling", () => {
    const nearest = (...candidates: readonly string[]): FactSpec => ({
        key: 'unavailable',
        cells: [],
        nearest: candidates.map((candidate) => ({ candidate, key: 'padding' })),
    })

    test("the variant path, which the keys write, is not part of the fix; the author's own variants are", () => {
        const of = (spec: string, facts: Readonly<Record<string, FactSpec>>) =>
            diagnose(`${FACADE}export const s = tx.style(${spec})\n`, {
                ...FACTS,
                ...facts,
            })[0]!
        const important = of(`{ padding: 'p-4.!' }`, {
            'p-4.': nearest('p-4!'),
        })
        assert.equal(important.code, 'TX1202')
        assert.equal(important.suggestedResolution, 'p-4!')
        assert.match(important.message, / Did you mean "p-4!"\?$/u)
        const nested = of(`{ $hover: { $md: { padding: 'focus:p-4.!' } } }`, {
            'p-4.': nearest('hover:md:focus:p-4!'),
        })
        assert.equal(nested.suggestedResolution, 'focus:p-4!')
        assert.equal(nested.candidate, 'hover:md:focus:p-4.!')
    })

    test('a class of another key is never the fix', () => {
        const [diagnostic] = diagnose(
            `${FACADE}export const s = tx.style({ margin: 'p-4.' })\n`
        )
        assert.equal(diagnostic!.code, 'TX1202')
        assert.equal(diagnostic!.suggestedResolution, undefined)
        assert.doesNotMatch(diagnostic!.message, /Did you mean/u)
    })
})

describe('TX1201: several classes in one string', () => {
    test('each class of another key is told its key; the array guidance stays', () => {
        const [mixed, own] = diagnose(
            `${FACADE}export const s = tx.style({ $hover: { padding: 'p-4  m-2 nope group' } })
export const t = tx.style({ padding: 'p-4 p-4' })
`,
            { ...FACTS, 'p-4': { ...FACTS['p-4']!, properties: ['padding'] } }
        )
        assert.equal(
            mixed!.message,
            '"p-4  m-2 nope group" is not one class: write one class per string, several in an array.'
        )
        assert.equal(
            mixed!.suggestedResolution,
            'm-2 sets margin: write it under margin. group has no key: write it under utilities.'
        )
        assert.equal(own!.code, 'TX1201')
        assert.equal(own!.suggestedResolution, undefined)
    })
})

describe('TX1214: a class no generated type lists', () => {
    const codes = (source: string, options: CompileOptions = {}) =>
        diagnose(source, FACTS, options).map((item) => item.code)

    test('a plain string warns at its literal, with the raw form as the fix, and builds', () => {
        const result = compileSources(
            {
                'app.ts': `${FACADE}export const s = tx.style({ filter: 'filter-haze', $hover: { filter: ['filter-haze'] } })\n`,
            },
            FACTS
        )
        assert.deepEqual(result.program.diagnostics.map(at), [
            'TX1214 2:38',
            'TX1214 2:72',
        ])
        const [first, nested] = result.program.diagnostics
        assert.equal(isBlocking(first!), false)
        assert.equal(
            first!.message,
            '"filter-haze" is a class of filter, but the generated types do not list it: TypeScript rejects the string.'
        )
        assert.equal(
            first!.suggestedResolution,
            'Write tx.css.raw("filter-haze").'
        )
        assert.equal(nested!.candidate, 'hover:filter-haze')
        assert.deepEqual(result.program.candidates, [
            'filter-haze',
            'hover:filter-haze',
        ])
    })

    test("the fix uses the author's name of the tx object", () => {
        const [diagnostic] = diagnose(
            `import { tx as styles } from '@tailwind-x/core'\nexport const s = styles.style({ filter: 'filter-haze' })\n`
        )
        assert.equal(
            diagnostic!.suggestedResolution,
            'Write styles.css.raw("filter-haze").'
        )
    })

    test('a raw class, an inline variant, an important mark and a listed class say nothing', () => {
        assert.deepEqual(
            codes(
                `${FACADE}export const s = tx.style({ filter: [tx.css.raw('filter-haze'), 'hover:filter-haze', 'filter-haze!'], width: 'w-13' })\n`
            ),
            []
        )
    })

    test('a wrong key keeps its error alone, and a spread style is told once, where it is written', () => {
        assert.deepEqual(
            codes(
                `${FACADE}export const s = tx.style({ padding: 'filter-haze' })\n`
            ),
            ['TX1203']
        )
        assert.deepEqual(
            diagnose(
                `${FACADE}const s = tx.style({ filter: 'filter-haze' })\nexport const t = tx.style({ $hover: { ...s } })\n`
            ).map(at),
            ['TX1214 2:31']
        )
    })

    test("a Style Contract's refusal comes alone; an admitted class still warns", () => {
        const source = (keys: string) =>
            `${FACADE}const card = tx.defineStyleContract('card', { keys: [${keys}] })\nexport const s = card.style({ filter: 'filter-haze' })\n`
        assert.deepEqual(codes(source(`'padding'`)), ['TX1301'])
        assert.deepEqual(codes(source(`'filter'`)), ['TX1214'])
    })
})
