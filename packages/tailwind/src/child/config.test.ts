// Unit tests of the config data check: the first value JSON cannot carry is named by its path.
import { describe, expect, test } from 'vitest'
import { unserializable } from './config.ts'

describe('unserializable', () => {
    test('data passes', () => {
        expect(
            unserializable({ a: [1, 'x', null, true, { b: 2 }] }, '$')
        ).toBeNull()
    })
    test.each([
        [
            { entries: [{ include: () => 0 }] },
            '$.entries[0].include (function)',
        ],
        [{ n: Number.NaN }, '$.n (non-finite number)'],
        [{ d: new Date(0) }, '$.d (Date instance)'],
        [{ u: undefined }, '$.u (undefined)'],
        [{ s: Symbol('x') }, '$.s (symbol)'],
    ])('%o is refused at its path', (value, problem) => {
        expect(unserializable(value, '$')).toBe(problem)
    })
})
