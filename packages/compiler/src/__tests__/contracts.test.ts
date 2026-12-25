/**
 * Style Contracts (styling guide "Style Contracts", keys-and-merging §6): `tx.defineStyleContract(name, { keys })`
 * and values built with `const value = contract.style({...})`, wherever the contract is declared. Every class of a
 * value is admitted by the keys on every path (TX1301), styles the element itself (TX1302), is no utilities class
 * (TX1304) and reads no variable (TX1305). Any other use of a contract is TX1003.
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
    'bg-red-50': { key: 'backgroundColor', cells: cellsOf('backgroundColor') },
    'text-white': { key: 'color', cells: cellsOf('color') },
    'text-red-700': { key: 'color', cells: cellsOf('color') },
    'border-red-500': { key: 'borderColor', cells: cellsOf('borderColor') },
    'border-t-red-500': {
        key: 'borderColor',
        cells: cellsOf('borderTopColor'),
    },
    'p-8': { key: 'padding', cells: cellsOf('padding') },
    'placeholder-gray-400': {
        key: 'color',
        cells: cellsOf('color'),
        target: '&::placeholder',
    },
    group: { key: 'marker', cells: [] },
    'w-(*)': { key: 'width', cells: cellsOf('width') },
} as const

const FACADE = `import { tx } from '@tailwind-x/core'\n`

const INPUT = `${FACADE}export const inputXstyle = tx.defineStyleContract('@acme/Input.xstyle', {
    keys: ['backgroundColor', 'color', 'borderColor'],
})
export const inputBase = inputXstyle.style({ backgroundColor: 'bg-red-50', color: 'text-white' })
`

const compile = (sources: Readonly<Record<string, string>>) =>
    compileSources(sources, FACTS)

describe('contract values', () => {
    test('a value is a handle literal; the contract is an empty object at run time; a family key takes its members', () => {
        const { codes, out } = compile({
            'input.ts': INPUT,
            'app.ts': `${FACADE}import { inputXstyle } from './input.ts'
export const danger = inputXstyle.style({
    borderColor: 'border-red-500',
    $hover: { borderColor: 'border-t-red-500' },
})
export const props = tx.props(danger)
`,
        })
        assert.deepEqual(codes, [])
        assert.match(out('input.ts'), /export const inputXstyle = \{\}/u)
        assert.match(
            out('input.ts'),
            /export const inputBase = \{"__txStyle":1,"bundles":\[\["backgroundColor",/u
        )
        const app = out('app.ts')
        assert.match(app, /export const danger = \{"__txStyle":1,/u)
        assert.match(
            app,
            /export const props = \(\{"className":"border-red-500 hover:border-t-red-500"\}\)/u
        )
        assert.doesNotMatch(app, /\btx\.|inputXstyle\.style/u)
    })

    test('a re-exported contract certifies like the declaration', () => {
        const { codes, out } = compile({
            'input.ts': INPUT,
            'index.ts': `export { inputXstyle } from './input.ts'\n`,
            'app.ts': `import { inputXstyle } from './index.ts'
export const calm = inputXstyle.style({ color: 'text-red-700' })
`,
        })
        assert.deepEqual(codes, [])
        assert.match(out('app.ts'), /export const calm = \{"__txStyle":1,/u)
    })

    test('a receiver that is no contract leaves the call as written, with no diagnostic', () => {
        const source = `import { motion } from 'motion-kit'
export const fade = motion.style({ opacity: 0, colour: 'nope' })
export const extended = motion.extend({ color: 'nope' })
`
        const { codes, out } = compile({ 'other.ts': source })
        assert.deepEqual(codes, [])
        assert.equal(out('other.ts'), source)
    })
})

describe('what a contract admits', () => {
    test('a key outside the contract is TX1301 on every path, a base write and a variant write alike', () => {
        const { program } = compile({
            'input.ts': INPUT,
            'app.ts': `import { inputXstyle } from './input.ts'
export const roomy = inputXstyle.style({
    padding: 'p-8',
    $hover: { padding: 'p-8' },
})
`,
        })
        assert.deepEqual(
            program.diagnostics.map((diagnostic) => [
                diagnostic.code,
                diagnostic.location?.line,
            ]),
            [
                ['TX1301', 3],
                ['TX1301', 4],
            ]
        )
        assert.match(
            program.diagnostics[0]!.message,
            /^Contract @acme\/Input\.xstyle does not allow padding/u
        )
    })

    test('another element is TX1302; a marker is TX1304; a variable is TX1305', () => {
        const { codes } = compile({
            'input.ts': INPUT,
            'app.ts': `${FACADE}import { inputXstyle } from './input.ts'
const width = tx.css.variable('width', { name: 'w' })
export const a = inputXstyle.style({ color: 'placeholder-gray-400' })
export const b = inputXstyle.style({ utilities: 'group' })
export const c = inputXstyle.style({ color: width.ref })
`,
        })
        assert.deepEqual(codes, ['TX1302', 'TX1304', 'TX1305'])
    })

    test('a variant that styles another element is TX1302 too: a registered one and an arbitrary condition', () => {
        const { program } = compile({
            'input.ts': INPUT,
            'app.ts': `${FACADE}import { inputXstyle } from './input.ts'
const childSvg = tx.condition('[&>svg]')
const dark = tx.condition('[.dark_&]')
const themed = tx.condition('[.theme-x]')
export const a = inputXstyle.style({ $placeholder: { color: 'text-red-700' } })
export const b = inputXstyle.style({ [childSvg]: { color: 'text-red-700' } })
export const c = inputXstyle.style({ $hover: { color: 'text-red-700' }, [dark]: { color: 'text-white' } })
export const d = inputXstyle.style({ [themed]: { color: 'text-white' } })
`,
        })
        // `[.theme-x]` is `&:is(.theme-x)` in Tailwind: a condition on the element, which a contract allows.
        assert.deepEqual(
            program.diagnostics.map((diagnostic) => [
                diagnostic.code,
                diagnostic.location?.line,
            ]),
            [
                ['TX1302', 6],
                ['TX1302', 7],
            ]
        )
        assert.match(
            program.diagnostics[0]!.message,
            /targets &::placeholder\.$/u
        )
        assert.match(program.diagnostics[1]!.message, /targets &>svg\.$/u)
    })

    test('a variant the host reports as global (a selector without &) is TX1105', () => {
        const { program } = compileSources(
            {
                'input.ts': INPUT,
                'app.ts': `import { inputXstyle } from './input.ts'
export const odd = inputXstyle.style({ $hover: { color: 'text-white' } })
`,
            },
            {
                ...FACTS,
                'text-white': {
                    key: 'color',
                    cells: cellsOf('color'),
                    variantTarget: ':root.theme-x',
                },
            }
        )
        assert.deepEqual(
            program.diagnostics.map((diagnostic) => diagnostic.code),
            ['TX1105']
        )
        assert.match(
            program.diagnostics[0]!.message,
            /takes no global or opaque variant: "hover:text-white" applies under :root\.theme-x/u
        )
    })

    test('the style object’s own problems are reported once the receiver is a contract', () => {
        const { codes } = compile({
            'input.ts': INPUT,
            'app.ts': `import { inputXstyle } from './input.ts'
declare const v: string
export const wrong = inputXstyle.style({ color: v })
`,
        })
        assert.deepEqual(codes, ['TX1001'])
    })
})

describe('contract declarations and uses', () => {
    test.each([
        [
            'local',
            `${FACADE}const c = tx.defineStyleContract('C', { keys: ['color'] })\nexport const out = c.extend({ color: 'text-white' })\n`,
        ],
        [
            'imported',
            `import { inputXstyle } from './input.ts'\nexport const out = inputXstyle.extend({ color: 'text-white' })\n`,
        ],
        [
            'namespaced',
            `import * as ui from './input.ts'\nexport const out = ui.inputXstyle.extend({ color: 'text-white' })\n`,
        ],
    ])('an unsupported method of a %s contract is TX1006', (_kind, source) => {
        const { codes } = compile({ 'input.ts': INPUT, 'app.ts': source })
        assert.deepEqual(codes, ['TX1006'])
    })

    test('keys are keys: a directional property and utilities are TX1209', () => {
        const { codes } = compile({
            'c.ts': `${FACADE}export const c = tx.defineStyleContract('C', { keys: ['paddingInline', 'utilities', 'color'] })\n`,
        })
        assert.deepEqual(codes, ['TX1209', 'TX1209'])
    })

    test('TX1209 names the key that holds a directional property; a name of no CSS property names none', () => {
        const { program } = compile({
            'c.ts': `${FACADE}export const c = tx.defineStyleContract('C', { keys: ['paddingInline', 'marginX'] })\n`,
        })
        assert.deepEqual(
            program.diagnostics.map((diagnostic) => diagnostic.message),
            [
                '"paddingInline" is not a key a contract can allow: allow padding, which holds its direction.',
                '"marginX" is not a key a contract can allow: list CSS properties in CSS-in-JS spelling.',
            ]
        )
    })

    test('any use but a top-level const value is TX1003: inline, destructured, element access, passed as a style', () => {
        const { codes } = compile({
            'input.ts': INPUT,
            'app.ts': `${FACADE}import { inputXstyle } from './input.ts'
export const inline = tx.props(inputXstyle.style({ color: 'text-white' }))
export function View() {
    return inputXstyle.style({ color: 'text-white' })
}
const { style } = inputXstyle
export const read = inputXstyle['style']
export const passed = tx.props(inputXstyle)
`,
        })
        assert.deepEqual(codes, [
            'TX1003',
            'TX1003',
            'TX1003',
            'TX1003',
            'TX1003',
        ])
    })

    test('a certified contract value is the module’s own, like a tx call; a .style() call on no contract is not', () => {
        const values = `import { inputXstyle } from './input.ts'
const notContract = { style: (value: object) => value }
export const danger = inputXstyle.style({ $hover: { color: 'text-white' } })
export const raw = notContract.style({ className: 'underline' })
`
        const { program } = compile({ 'input.ts': INPUT, 'values.ts': values })
        const owned = program.files.get('values.ts')!.owned
        const call = "inputXstyle.style({ $hover: { color: 'text-white' } })"
        const start = values.indexOf(call)
        assert.deepEqual(owned, [[start, start + call.length]])
        // The contract's own module: its tx call and its certified value, nothing else.
        assert.deepEqual(
            program.files
                .get('input.ts')!
                .owned.map(([from, to]) => INPUT.slice(from, to).split('(')[0]),
            ['tx.defineStyleContract', 'inputXstyle.style']
        )
    })
})
