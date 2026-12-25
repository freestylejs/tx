import assert from 'node:assert/strict'
import { themeFamily, themeOverride } from '@tailwind-x/runtime/theme'
import { describe, test } from 'vitest'

// tokens-and-themes guide "Theme application": the residuals of a Theme Family and a Theme Override.
describe('themeFamily', () => {
    test('attrs(mode) is { "data-tx-mode": mode } and nothing else; attrs() is the default mode', () => {
        const family = themeFamily('system')
        assert.equal(family.defaultMode, 'system')
        assert.deepEqual(family.attrs(), { 'data-tx-mode': 'system' })
        for (const mode of ['light', 'dark', 'system'] as const)
            assert.deepEqual(family.attrs(mode), { 'data-tx-mode': mode })
        assert.deepEqual(themeFamily('dark').attrs(), {
            'data-tx-mode': 'dark',
        })
    })

    test('an unknown mode throws TX1261', () => {
        const family = themeFamily('light')
        assert.throws(
            () => family.attrs('dim'),
            /^Error: TX1261: theme mode is "light", "dark" or "system", not "dim"$/u
        )
        assert.throws(() => family.attrs(''), /TX1261/u)
    })
})

describe('themeOverride', () => {
    test('attrs() is { "data-tx-theme-override": id }', () => {
        const override = themeOverride('txo_0123456789')
        assert.deepEqual(override.attrs(), {
            'data-tx-theme-override': 'txo_0123456789',
        })
        assert.deepEqual(Object.keys(override.attrs()), [
            'data-tx-theme-override',
        ])
    })
})
