// The memoized key functions (`longhandFootprint`, `declarationCells`, `canonicalProperty`) share their answers,
// so an answer is frozen: a caller that mutates one cannot change the next call's answer. And a memo never changes an
// answer: a warmed instance and a fresh one (cold memos, the other order) agree for every property in every mode.
import assert from 'node:assert/strict'
import {
    canonicalProperty,
    declarationCells,
    longhandFootprint,
    TX_CSS_PROPERTIES,
    TX_KEY_WRITING_MODES,
    TX_SHORTHANDS,
} from '@tailwind-x/model'
import { describe, test, vi } from 'vitest'

/** Every property the key model knows, in kebab and canonical spelling, plus a custom property. */
const PROPERTIES = [
    ...new Set([
        ...TX_CSS_PROPERTIES,
        ...TX_CSS_PROPERTIES.map(canonicalProperty),
        ...Object.keys(TX_SHORTHANDS),
        '-webkit-line-clamp',
        'WebkitFontSmoothing',
        '--card-gap',
    ]),
]

type Model = typeof import('@tailwind-x/model')

/** Every answer of the three functions, in a given order of properties. */
function answers(model: Model, properties: readonly string[]) {
    const out: Record<string, unknown> = {}
    for (const property of properties) {
        const canonical = model.canonicalProperty(property)
        out[`canonical ${property}`] = canonical
        for (const link of [false, true])
            out[`cells ${link} ${canonical}`] = [
                ...model.declarationCells({ property: canonical, link }),
            ]
        for (const mode of model.TX_KEY_WRITING_MODES)
            out[`footprint ${mode} ${canonical}`] = [
                ...model.longhandFootprint(canonical, mode),
            ]
    }
    return out
}

describe('memoized key functions', () => {
    test('a shared answer is frozen: mutating it throws, and the next call answers the same', () => {
        const mode = TX_KEY_WRITING_MODES[0]
        const footprint = longhandFootprint('paddingInline', mode)
        const cells = declarationCells({ property: 'padding', link: false })
        const before = { footprint: [...footprint], cells: [...cells] }
        assert.ok(Object.isFrozen(footprint) && Object.isFrozen(cells))
        assert.throws(() => (footprint as string[]).push('top'), TypeError)
        assert.throws(() => {
            ;(cells as string[])[0] = 'margin'
        }, TypeError)
        assert.throws(() => (cells as string[]).sort(), TypeError)
        assert.deepEqual(
            {
                footprint: [...longhandFootprint('paddingInline', mode)],
                cells: [
                    ...declarationCells({ property: 'padding', link: false }),
                ],
            },
            before
        )
        // The nested footprint of a shorthand is frozen too, and stays its own.
        assert.ok(Object.isFrozen(longhandFootprint('border', mode)))
    })

    test('a warmed instance answers exactly what a fresh one answers, for every property, mode and link', async () => {
        // Warm this instance in one order, after the mutation attempts above.
        const warmed = answers(await import('@tailwind-x/model'), PROPERTIES)
        vi.resetModules()
        const fresh: Model = await import('@tailwind-x/model')
        assert.notEqual(fresh.longhandFootprint, longhandFootprint)
        // Cold memos, the reverse order: the first call of each key computes it.
        const cold = answers(fresh, PROPERTIES.toReversed())
        assert.equal(Object.keys(cold).length, Object.keys(warmed).length)
        for (const [name, value] of Object.entries(warmed))
            assert.deepEqual(cold[name], value, name)
    })
})
