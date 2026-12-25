import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { classTokens, holdsClass } from './class_tokens.ts'

// "Holds the class selector" (session reference F)
// is CSS class-token identity, not a substring of the selector text.
describe('class tokens of a selector', () => {
    test('decodes escapes and reads variant, important and fractional names', () => {
        assert.deepEqual([...classTokens(String.raw`.\70 -4`)], ['p-4'])
        assert.deepEqual(
            [...classTokens(String.raw`.hover\:p-9:hover`)],
            ['hover:p-9']
        )
        assert.deepEqual([...classTokens(String.raw`.\!p-4`)], ['!p-4'])
        assert.deepEqual([...classTokens(String.raw`.w-1\/2`)], ['w-1/2'])
        assert.deepEqual([...classTokens(String.raw`.p-1\.5`)], ['p-1.5'])
        assert.deepEqual([...classTokens(String.raw`.-mt-4`)], ['-mt-4'])
        assert.deepEqual([...classTokens(String.raw`.\31 0`)], ['10'])
    })

    test('does not read a class token from attribute selectors, strings or comments', () => {
        assert.equal(holdsClass('[data-code=".p-4"]', 'p-4'), false)
        assert.equal(
            holdsClass(String.raw`[data-a='x'][data-b=".p-4\"]'].q`, 'p-4'),
            false
        )
        assert.equal(holdsClass(':is([title=".p-4"])', 'p-4'), false)
        assert.equal(holdsClass('/* .p-4 */ .q', 'p-4'), false)
        assert.equal(holdsClass('.q:not([data-code=".p-4"])', 'q'), true)
    })

    test('requires an exact name: neighbours and prefixes are other classes', () => {
        assert.equal(holdsClass('.p-40', 'p-4'), false)
        assert.equal(holdsClass(String.raw`.hover\:p-4`, 'p-4'), false)
        assert.equal(holdsClass('.p-4-x', 'p-4'), false)
        assert.equal(holdsClass(String.raw`.p-4\:x`, 'p-4'), false)
        assert.equal(holdsClass('.p-4', 'p-4'), true)
        assert.equal(holdsClass('.a.p-4:hover', 'p-4'), true)
        assert.equal(holdsClass('.a > .p-4 ~ .b', 'p-4'), true)
    })

    test('counts the arguments of :is(), :not(), :where() and :has()', () => {
        assert.equal(holdsClass(':is(.a, .p-4)', 'p-4'), true)
        assert.equal(holdsClass(':not(.p-4)', 'p-4'), true)
        assert.equal(holdsClass(':where(.x .p-4)', 'p-4'), true)
        assert.equal(holdsClass('.a:has(> .p-4)', 'p-4'), true)
    })

    test('ignores a dot that does not start an identifier', () => {
        assert.deepEqual([...classTokens(':nth-child(2n+.5)')], [])
        assert.deepEqual([...classTokens('a.')], [])
    })
})
