import assert from 'node:assert/strict'
import { test } from 'vitest'
import { compileSources } from './support/sources.ts'
import { execute } from './support/execute.ts'

const declaration = `import { tx } from '@tailwind-x/core'
const card = tx.slotRecipe({
    slots: ['root', 'title'],
    base: {
        root: tx.style({ padding: 'p-4' }),
        title: tx.style({ display: 'block' })
    },
    variants: { compact: { true: { root: tx.style({ padding: 'p-2' }) }, false: {} } },
    defaultVariants: { compact: false }
})
const chosen = card()
const selected = card({ compact: Boolean(1) })
`

const facts = {
    'p-4': {
        key: 'padding',
        cells: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
    },
    'p-2': {
        key: 'padding',
        cells: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
    },
    block: { key: 'display', cells: ['display'] },
} as const

test('slot members retain the same handle semantics for hoisted, direct and local selections', () => {
    const { allCodes, out } = compileSources(
        {
            'app.ts':
                declaration +
                `
export const hoisted = tx.props(chosen.title)
export const direct = tx.props(card().title)
export const dynamic = tx.className(selected.root)
export const local = () => { const slots = card(); return tx.props(slots.title) }
export const changing = (compact) => tx.className(card({ compact }).root)
`,
        },
        facts
    )
    assert.deepEqual(allCodes, [])
    const values = execute(out('app.ts')) as {
        hoisted: { className: string }
        direct: { className: string }
        dynamic: string
        local: () => { className: string }
        changing: (compact: boolean) => string
    }
    assert.deepEqual(values.hoisted, { className: 'block' })
    assert.deepEqual(values.direct, values.hoisted)
    assert.deepEqual(values.local(), values.hoisted)
    assert.equal(values.dynamic, 'p-2')
    assert.equal(values.changing(true), 'p-2')
    assert.equal(values.changing(false), 'p-4')
})

test('whole known slot results and absent members are rejected even without a foldable selection', () => {
    const { allCodes, program } = compileSources(
        {
            'app.ts':
                declaration +
                `
export const whole = tx.className(chosen)
export const direct = tx.props(card())
export const dynamic = tx.compose(selected)
export const missing = tx.className(chosen.unknown)
export const dynamicMissing = (compact) => tx.props(card({ compact }).unknown)
export const localWhole = () => { const slots = card(); return tx.props(slots) }
export const localMissing = () => { const slots = card(); return tx.props(slots.unknown) }
`,
        },
        facts
    )
    assert.deepEqual(allCodes, [
        'TX1504',
        'TX1504',
        'TX1504',
        'TX1006',
        'TX1006',
        'TX1504',
        'TX1006',
    ])
    for (const diagnostic of program.diagnostics)
        assert.equal(diagnostic.location?.file, 'app.ts')
})
