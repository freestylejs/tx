/**
 * Recipes (styling guide "Recipes and slots"): a declaration becomes the runtime recipe over its style handles
 * (`@tailwind-x/runtime/recipe`, I13). The emitted module is executed with the real runtime, so the order the
 * guide states (base → axes → compounds → caller, each later step replacing an earlier key whole) is proven on the
 * residual itself.
 */
import assert from 'node:assert/strict'
import * as merge from '@tailwind-x/runtime/merge'
import * as recipe from '@tailwind-x/runtime/recipe'
import { describe, test } from 'vitest'
import { applyEdits, RUNTIME_MODULES } from '../index.ts'
import { compileSources } from './support/sources.ts'

const FACTS = {
    'inline-flex': { key: 'display', cells: ['display'] },
    grid: { key: 'display', cells: ['display'] },
    'p-3': { key: 'padding', cells: ['paddingTop', 'paddingBottom'] },
    'p-2': { key: 'padding', cells: ['paddingTop', 'paddingBottom'] },
    'p-4': { key: 'padding', cells: ['paddingTop', 'paddingBottom'] },
    'pt-2': { key: 'padding', cells: ['paddingTop'] },
    'bg-blue-600': { key: 'backgroundColor', cells: ['backgroundColor'] },
    'bg-transparent': { key: 'backgroundColor', cells: ['backgroundColor'] },
    'w-full': { key: 'width', cells: ['width'] },
    'font-semibold': { key: 'fontWeight', cells: ['fontWeight'] },
    'font-medium': { key: 'fontWeight', cells: ['fontWeight'] },
    'text-red-700': { key: 'color', cells: ['color'] },
} as const

const FACADE = `import { tx } from '@tailwind-x/core'\n`

const BUTTON = `${FACADE}const base = tx.style({ display: 'inline-flex', padding: 'p-3' })
export const button = tx.recipe({
    base,
    variants: {
        tone: {
            primary: tx.style({ backgroundColor: 'bg-blue-600' }),
            quiet: tx.style({ backgroundColor: 'bg-transparent' }),
        },
        size: { sm: tx.style({ padding: 'p-2' }), lg: tx.style({ padding: 'p-4' }) },
        full: { true: tx.style({ width: 'w-full' }), false: {} },
    },
    defaultVariants: { tone: 'primary', size: 'sm', full: false },
    compoundVariants: [
        { when: { tone: 'quiet', size: 'lg' }, use: tx.style({ fontWeight: 'font-semibold' }) },
    ],
})
export const caller = tx.style({ padding: 'pt-2' })
`

type Exports = Readonly<Record<string, unknown>>

/** Runs a compiled module with the real runtime injected; its exports by name. */
function execute(text: string): Exports {
    const names = [...text.matchAll(/^export const (\w+)/gmu)].map(
        (match) => match[1]!
    )
    const body = text
        .replace(/^import \* as \w+ from .*$/gmu, '')
        .replaceAll(/^export const /gmu, 'const ')
    // oxlint-disable-next-line no-new-func -- execute the actual residual with the real runtime injected.
    const run = new Function(
        RUNTIME_MODULES.merge.local,
        RUNTIME_MODULES.recipe.local,
        `${body}\nreturn { ${names.join(', ')} }`
    ) as (merge: unknown, recipe: unknown) => Exports
    return run(merge, recipe)
}

type Recipe = (
    selection?: Readonly<Record<string, unknown>>,
    ...caller: unknown[]
) => merge.ResidualStyleHandle

describe('tx.recipe(): the residual is the runtime recipe over handles', () => {
    test('defaults, a selection, a boolean choice, a compound and the caller, in that order', () => {
        const { codes, program, out } = compileSources(
            { 'b.ts': BUTTON },
            FACTS
        )
        assert.deepEqual(codes, [])
        const text = out('b.ts')
        assert.deepEqual(program.files.get('b.ts')!.runtime, ['recipe'])
        assert.match(
            text,
            /export const button = \/\* @__PURE__ \*\/ __txRecipe\.createRecipe\(\{"base":base,/u
        )
        assert.doesNotMatch(text, /\btx\./u)
        const { button, caller } = execute(text) as {
            button: Recipe
            caller: merge.ResidualStyleHandle
        }
        const classes = (
            selection?: Readonly<Record<string, unknown>>,
            ...rest: unknown[]
        ) => merge.className(button(selection, ...rest))
        assert.equal(classes(), 'inline-flex bg-blue-600 p-2')
        assert.equal(classes({ size: 'lg' }), 'inline-flex bg-blue-600 p-4')
        assert.equal(
            classes({ full: true }),
            'inline-flex bg-blue-600 p-2 w-full'
        )
        assert.equal(
            classes({ tone: 'quiet', size: 'lg' }),
            'inline-flex bg-transparent p-4 font-semibold'
        )
        // The caller's padding replaces the size choice's whole key: only the top padding is left.
        assert.equal(
            classes({ size: 'lg' }, caller),
            'inline-flex bg-blue-600 pt-2'
        )
        // An axis passed as undefined keeps its default.
        assert.equal(classes({ size: undefined }), classes())
    })

    test('a slot recipe gives one handle per slot; a caller styles one slot by name', () => {
        const { codes, program, out } = compileSources(
            {
                'c.ts': `${FACADE}const root = tx.style({ display: 'grid', padding: 'p-4' })
export const card = tx.slotRecipe({
    slots: ['root', 'title'],
    base: { root, title: tx.style({ fontWeight: 'font-medium' }) },
    variants: { tone: { alert: { title: tx.style({ color: 'text-red-700' }) }, calm: {} } },
    defaultVariants: { tone: 'calm' },
})
export const tight = tx.style({ padding: 'p-2' })
`,
            },
            FACTS
        )
        assert.deepEqual(codes, [])
        assert.deepEqual(program.files.get('c.ts')!.runtime, ['recipe'])
        const text = out('c.ts')
        assert.match(text, /"base":\{"root":root,"title":\{"__txStyle":1,/u)
        const { card, tight } = execute(text) as {
            card: (
                selection?: Readonly<Record<string, unknown>>,
                caller?: Readonly<Record<string, unknown>>
            ) => Readonly<Record<string, merge.ResidualStyleHandle>>
            tight: merge.ResidualStyleHandle
        }
        const calm = card()
        assert.equal(merge.className(calm.root), 'grid p-4')
        assert.equal(merge.className(calm.title), 'font-medium')
        const alert = card({ tone: 'alert' }, { root: tight })
        assert.equal(merge.className(alert.root), 'grid p-2')
        assert.equal(merge.className(alert.title), 'font-medium text-red-700')
    })

    test('a module-scope tx.compose is a style: in tx.props it folds, as a choice it is referenced', () => {
        const { codes, out } = compileSources(
            {
                'm.ts': `${FACADE}const a = tx.style({ display: 'grid' })
const b = tx.style({ padding: 'p-2' })
export const both = tx.compose(a, b)
export const props = tx.props(both)
export const r = tx.recipe({ variants: { on: { true: both, false: {} } } })
`,
            },
            FACTS
        )
        assert.deepEqual(codes, [])
        const text = out('m.ts')
        assert.match(
            text,
            /export const props = \(\{"className":"grid p-2"\}\)/u
        )
        assert.match(text, /"true":both/u)
        const { r } = execute(text) as { r: Recipe }
        assert.equal(merge.className(r({ on: true })), 'grid p-2')
        assert.equal(merge.className(r({ on: false })), '')
    })
})

describe('static selections fold', () => {
    test('named and member handles are shared by recipe declarations, including nested arrays', () => {
        const source = `${FACADE}const layout = tx.style({ display: 'grid' })
const alias = layout
const sheet = tx.create({ pad: { padding: 'p-3' }, wide: { width: 'w-full' } })
const tight = tx.style({ padding: 'p-2' })
const weight = tx.style({ fontWeight: 'font-semibold' })
export const r = tx.recipe({
    base: [alias, [sheet.pad, sheet.wide]],
    variants: { size: { small: tight, large: [sheet.pad, [weight]] } },
    defaultVariants: { size: 'large' },
    compoundVariants: [{ when: { size: 'large' }, use: [weight, tight] }],
})
export const fixed = tx.className(r())
export const dynamic = (size) => tx.className(r({ size }))
export const direct = tx.className(layout, sheet.pad, sheet.wide, sheet.pad, weight, tight)
`
        const { codes, out } = compileSources({ 'r.ts': source }, FACTS)
        assert.deepEqual(codes, [])
        const text = out('r.ts')
        const declaration = text
            .split('\n')
            .find((line) => line.startsWith('export const r = '))
        assert.ok(declaration)
        assert.match(
            declaration,
            /"base":\[alias, \[sheet\.pad, sheet\.wide\]\]/u
        )
        assert.match(
            declaration,
            /"small":tight,"large":\[sheet\.pad, \[weight\]\]/u
        )
        assert.match(declaration, /"use":\[weight, tight\]/u)
        assert.doesNotMatch(declaration, /"__txStyle"/u)
        const values = execute(text) as {
            fixed: string
            dynamic: (size: string) => string
            direct: string
        }
        assert.equal(values.fixed, values.direct)
        assert.equal(values.dynamic('large'), values.direct)
        assert.equal(values.direct, 'grid w-full font-semibold p-2')
    })

    test('an imported named handle is referenced while an inline style is lowered in place', () => {
        const { codes, out } = compileSources(
            {
                'styles.ts': `${FACADE}export const layout = tx.style({ display: 'grid' })`,
                'r.ts': `${FACADE}import { layout } from './styles.ts'
export const r = tx.recipe({ base: layout, variants: { size: { small: tx.style({ padding: 'p-2' }), large: [layout, [tx.style({ padding: 'p-4' })]] } } })
export const fixed = tx.className(r({ size: 'small' }))
export const large = tx.className(r({ size: 'large' }))
export const dynamic = (size) => tx.className(r({ size }))
`,
            },
            FACTS
        )
        assert.deepEqual(codes, [])
        const text = out('r.ts')
        assert.match(
            text,
            /"base":layout,"variants":\{"size":\{"small":\{"__txStyle":1,/u
        )
        assert.match(text, /"large":\[layout, \[\{"__txStyle":1,/u)
        assert.equal((text.match(/"__txStyle"/gu) ?? []).length, 2)
        assert.match(text, /export const fixed = "grid p-2"/u)
        assert.match(text, /export const large = "grid p-4"/u)
        assert.doesNotMatch(text, /\btx\./u)
        const linked = text.replace(
            "import { layout } from './styles.ts'",
            out('styles.ts')
        )
        const values = execute(linked) as { dynamic: (size: string) => string }
        assert.equal(values.dynamic('small'), 'grid p-2')
        assert.equal(values.dynamic('large'), 'grid p-4')
    })

    test('a runtime recipe evaluates its inputs in source order even for numeric names', () => {
        const source = `${FACADE}const style = tx.style({ display: 'grid' })
export const events = []
const note = (name) => { events.push(name); return style }
const r = tx.recipe({
    base: [note('base'), ...[note('spread')]],
    variants: {
        '2': { '2': note('2:2'), '1': note('2:1') },
        '1': { on: note('1:on') },
    },
})
export const selected = tx.className(r({ '2': 2, '1': 'on' }))
`
        const { codes, out } = compileSources({ 'r.ts': source }, FACTS)
        assert.deepEqual(codes, [])
        const values = execute(out('r.ts')) as {
            events: string[]
            selected: string
        }
        assert.deepEqual(values.events, [
            'base',
            'spread',
            '2:2',
            '2:1',
            '1:on',
        ])
        assert.equal(values.selected, 'grid')
    })

    test('ordered nested recipe inputs agree with dynamic selection and direct composition', () => {
        const source = `${FACADE}const layout = tx.style({ display: 'grid' })
const padding = tx.style({ padding: 'p-3' })
const tight = tx.style({ padding: 'p-2' })
const color = tx.style({ color: 'text-red-700' })
const weight = tx.style({ fontWeight: 'font-medium' })
const heavy = tx.style({ fontWeight: 'font-semibold' })
const wide = tx.style({ width: 'w-full' })
const r = tx.recipe({
    base: [layout, [false, padding]],
    variants: { tone: { loud: [color, [null, tight]], calm: {} } },
    defaultVariants: { tone: 'loud' },
    compoundVariants: [
        { when: { tone: 'loud' }, use: [weight, [wide]] },
        { when: { tone: 'loud' }, use: [heavy, [padding]] },
    ],
})
export const fixed = tx.className(r())
export const explicit = tx.className(r({ tone: 'loud' }))
export const calm = tx.className(r({ tone: 'calm' }))
export const dynamic = (tone) => tx.className(r({ tone }))
export const direct = tx.className(layout, padding, color, tight, weight, wide, heavy, padding)
export const directCalm = tx.className(layout, padding)
`
        const { codes, out } = compileSources({ 'r.ts': source }, FACTS)
        assert.deepEqual(codes, [])
        const text = out('r.ts')
        const values = execute(text) as {
            fixed: string
            explicit: string
            calm: string
            dynamic: (tone: string | undefined) => string
            direct: string
            directCalm: string
        }
        assert.equal(values.fixed, values.direct)
        assert.equal(values.explicit, values.direct)
        assert.equal(values.dynamic(undefined), values.direct)
        assert.equal(values.dynamic('loud'), values.direct)
        assert.equal(values.calm, values.directCalm)
        assert.equal(values.dynamic('calm'), values.directCalm)
        assert.match(text, /export const fixed = "[^"]+"/u)
    })

    test('a literal selection and static styles fold to what the runtime recipe returns', () => {
        const source = `${BUTTON}export const lg = tx.props(button({ size: 'lg' }), caller)
export const plain = tx.className(button())
export const quiet = button({ tone: 'quiet', full: true })
export const quietClass = tx.className(quiet)
export const later = (on) => tx.className(on && button({ size: 'lg' }))
`
        const { codes, program, out } = compileSources(
            { 'b.ts': source },
            FACTS
        )
        assert.deepEqual(codes, [])
        const text = out('b.ts')
        assert.match(
            text,
            /export const lg = \(\{"className":"inline-flex bg-blue-600 pt-2"\}\)/u
        )
        assert.match(
            text,
            /export const plain = "inline-flex bg-blue-600 p-2"/u
        )
        assert.match(
            text,
            /export const quietClass = "inline-flex bg-transparent p-2 w-full"/u
        )
        // Under a condition the folded selection is one entry of a fold table (architecture §4.6): no merge runtime.
        assert.match(
            text,
            /export const later = \(on\) => \(\["","[^"]+"\]\[\(\(on\) \? 1 : 0\)\]\)/u
        )
        assert.deepEqual(program.files.get('b.ts')!.runtime, ['recipe'])
        // Each fold equals the runtime recipe called on the emitted residual.
        const exports = execute(text) as {
            button: Recipe
            caller: merge.ResidualStyleHandle
            plain: string
            quietClass: string
            later: (on: boolean) => string
        }
        assert.equal(exports.plain, merge.className(exports.button()))
        assert.equal(
            exports.quietClass,
            merge.className(exports.button({ tone: 'quiet', full: true }))
        )
        assert.equal(
            exports.later(true),
            merge.className(exports.button({ size: 'lg' }))
        )
        assert.equal(exports.later(false), '')
    })
})

describe('recipe problems', () => {
    test('a default or a compound naming no declared axis or choice is TX1006', () => {
        const { codes } = compileSources(
            {
                'r.ts': `${FACADE}export const r = tx.recipe({
    variants: { size: { sm: tx.style({ padding: 'p-2' }) } },
    defaultVariants: { size: 'xl', tone: 'quiet' },
    compoundVariants: [{ when: { size: 'sm', full: true }, use: tx.style({ width: 'w-full' }) }],
})
`,
            },
            FACTS
        )
        assert.deepEqual(codes, ['TX1006', 'TX1006', 'TX1006'])
    })

    test('a static call-site selection naming no declared axis or choice is TX1006, not a silent drop', () => {
        const { program } = compileSources(
            {
                'b.ts': `${BUTTON}export const xl = tx.props(button({ size: 'xl' }))
export const odd = tx.className(button({ shape: 'round' }))
export const fine = tx.className(button({ size: 'lg' }))
`,
            },
            FACTS
        )
        assert.deepEqual(
            program.diagnostics.map((diagnostic) => diagnostic.code),
            ['TX1006', 'TX1006']
        )
        assert.match(
            program.diagnostics[0]!.message,
            /"xl" is not a choice of size: its choices are/u
        )
        assert.match(
            program.diagnostics[1]!.message,
            /names the axis shape, which the recipe does not declare/u
        )
    })

    test('a whole tx.create() result as a choice is TX1504; a recipe passed as a style is TX1006', () => {
        const { codes } = compileSources(
            {
                'r.ts': `${FACADE}const sheet = tx.create({ root: { display: 'grid' } })
export const r = tx.recipe({ variants: { on: { true: sheet } } })
export const p = tx.props(r)
`,
            },
            FACTS
        )
        assert.deepEqual(codes, ['TX1504', 'TX1006'])
    })

    test('a dynamic selection stays a runtime call of the residual recipe', () => {
        const source = `${FACADE}${BUTTON.slice(FACADE.length)}export const view = (tone) => tx.props(button({ tone }), caller)
`
        const { codes, program, out } = compileSources(
            { 'b.ts': source },
            FACTS
        )
        assert.deepEqual(codes, [])
        assert.deepEqual(program.files.get('b.ts')!.runtime, [
            'merge',
            'recipe',
        ])
        const text = out('b.ts')
        assert.match(
            text,
            /__txRuntime\.props\(button\(\{ tone \}\), \{"__txStyle":1,/u
        )
        const { view } = execute(text) as {
            view: (tone: string) => { className: string }
        }
        assert.deepEqual(view('quiet'), {
            className: 'inline-flex bg-transparent pt-2',
        })
        assert.equal(
            applyEdits(source, program.files.get('b.ts')!.edits, []).includes(
                'tx.'
            ),
            false
        )
    })
})
