import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { hashObject, stableJson } from '../hash.ts'

describe('stableJson compact fast path', () => {
    test('matches the normalized path byte-for-byte across JS values, Sets, Maps and UTF-8 keys', () => {
        const cases: readonly unknown[] = [
            null,
            undefined,
            true,
            false,
            0,
            -0,
            42,
            3.14,
            Number.NaN,
            Number.POSITIVE_INFINITY,
            Number.NEGATIVE_INFINITY,
            '',
            'hello\n"world"\\🎉',
            123456789012345678901234567890n,
            [],
            {},
            [1, undefined, null, 2n, 'a', () => 1, Symbol('x')],
            {
                z: 1,
                a: undefined,
                '\uD83D\uDE00': 'emoji',
                '\uE000': 'pua',
                b: 99n,
                fn: () => 2,
                sym: Symbol('y'),
                nested: {
                    set: new Set(['b', 'a', 1, undefined, { k: 2, j: 1 }]),
                    map: new Map<unknown, unknown>([
                        ['beta', [1, 2]],
                        ['alpha', { d: 4, c: 3 }],
                        [10, true],
                    ]),
                },
            },
            new Set(),
            new Map(),
        ]
        for (const value of cases) {
            assert.equal(stableJson(value), stableJson(value, 0))
        }
        assert.equal(hashObject({ b: 2, a: 1 }), hashObject({ a: 1, b: 2 }))
    })

    test('rejects cyclic structures identically in compact and spaced modes', () => {
        const cyclic: Record<string, unknown> = {}
        cyclic.self = cyclic
        assert.throws(() => stableJson(cyclic), TypeError)
        assert.throws(() => stableJson(cyclic, 2), TypeError)
    })
})
