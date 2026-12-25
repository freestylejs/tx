import assert from 'node:assert/strict'
import { compareUtf8, sortedUniqueUtf8 } from '@tailwind-x/model'
import { test } from 'vitest'

// UTF-8 byte order is the reference; a lone surrogate encodes as U+FFFD.
function byUtf8Bytes(values: readonly string[]): string[] {
    return [...new Set(values)].sort((left, right) =>
        Buffer.compare(Buffer.from(left), Buffer.from(right))
    )
}

function randomString(next: () => number, alphabet: readonly string[]) {
    const length = Math.floor(next() * 6)
    let value = ''
    for (let index = 0; index < length; index += 1)
        value += alphabet[Math.floor(next() * alphabet.length)]
    return value
}

function generator(seed: number) {
    let state = seed
    return () => {
        state = (state * 1_103_515_245 + 12_345) % 2 ** 31
        return state / 2 ** 31
    }
}

const ALPHABETS = {
    ascii: ['a', 'b', 'z', '-', ':', '[', '!', '0', '9', 'A'],
    bmp: ['a', 'é', 'ÿ', '中', '', '￯', 'z'],
    supplementary: ['a', '\u{1f600}', '\u{10000}', '', '￯', 'z'],
    loneSurrogates: ['a', '\ud800', '\udfff', '\u{1f600}', '�', 'z'],
}

for (const [name, alphabet] of Object.entries(ALPHABETS)) {
    test(`sortedUniqueUtf8 equals UTF-8 byte order for ${name} strings`, () => {
        const next = generator(name.length * 7919)
        for (let round = 0; round < 200; round += 1) {
            const values = Array.from({ length: 30 }, () =>
                randomString(next, alphabet)
            )
            const expected = byUtf8Bytes(values)
            assert.deepEqual(sortedUniqueUtf8(values), expected)
            assert.deepEqual(
                [...new Set(values)].sort(compareUtf8),
                expected,
                'the comparator itself agrees with byte order'
            )
        }
    })
}

test('a Set of any size sorts as the same values in an array, into a new array', () => {
    for (const values of [
        [],
        ['b'],
        ['b', 'a'],
        ['\u{1F600}', 'z', 'b', 'z'],
    ]) {
        const set = new Set(values)
        const sorted = sortedUniqueUtf8(set)
        assert.deepEqual(sorted, sortedUniqueUtf8(values))
        assert.deepEqual(sorted, byUtf8Bytes(values))
        sorted.push('added')
        assert.equal(set.has('added'), false)
    }
})
