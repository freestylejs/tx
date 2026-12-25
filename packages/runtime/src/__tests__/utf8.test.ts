import assert from 'node:assert/strict'
import { test } from 'vitest'
import { compareUtf8Bytes } from '../utf8.ts'

test('runtime UTF-8 ordering matches byte comparison including replacement-byte ties', () => {
    assert.ok(compareUtf8Bytes('contract:\uE000', 'contract:\u{10000}') < 0)
    assert.ok(compareUtf8Bytes('contract:\u{10000}', 'contract:\uE000') > 0)

    assert.equal(compareUtf8Bytes('contract:\uD800', 'contract:\uD801'), 0)
})

test('runtime UTF-8 ordering puts an exact byte prefix before its extension', () => {
    for (const [prefix, extension] of [
        ['', 'contract'],
        ['contract', 'contract:style'],
        ['contract:é', 'contract:éclair'],
        ['contract:\u{10000}', 'contract:\u{10000}:nested'],
    ] as const) {
        assert.equal(compareUtf8Bytes(prefix, extension), -1)
        assert.equal(compareUtf8Bytes(extension, prefix), 1)
        assert.equal(compareUtf8Bytes(prefix, prefix), 0)
        assert.equal(
            Math.sign(
                Buffer.compare(Buffer.from(prefix), Buffer.from(extension))
            ),
            -1
        )
    }
})

// The comparison replaced `TextEncoder`: code points order UTF-8 bytes, and
// an unpaired surrogate encodes to U+FFFD. This pins the equivalence over
// every boundary a contract key or variable name can reach.
const UTF8_CORPUS = [
    '',
    'a',
    'ab',
    'contract',
    'contract:',
    'contract:style',
    'A',
    'Z',
    'z',
    '\u0000',
    ' ',
    '~',
    '\u007f',
    '\u0080',
    '\u07ff',
    '\u0800',
    '\ud7ff',
    '\ue000',
    '\uf8ff',
    '\ufffd',
    '\uffff',
    '\u{10000}',
    '\u{10001}',
    '\u{10ffff}',
    '\u{1f600}',
    'contract:\uE000',
    'contract:\u{10000}',
    'contract:\uE000:x',
    '\ud800',
    '\ud801',
    '\udc00',
    '\udfff',
    'a\ud800',
    'a\ud800b',
    '\ud800\ud800',
    '\ud83d\ude00',
    '\ud83d\ude00a',
    'é',
    'éclair',
    'e\u0301',
    'ﬀ',
    'ﬀx',
]

test('code-point comparison equals UTF-8 byte comparison over the corpus', () => {
    const sign = (value: number) => (value < 0 ? -1 : value > 0 ? 1 : 0)
    for (const left of UTF8_CORPUS) {
        for (const right of UTF8_CORPUS) {
            const expected = sign(
                Buffer.compare(Buffer.from(left), Buffer.from(right))
            )
            assert.equal(
                sign(compareUtf8Bytes(left, right)),
                expected,
                JSON.stringify([left, right])
            )
            assert.equal(
                sign(compareUtf8Bytes(right, left)),
                expected === 0 ? 0 : -expected,
                JSON.stringify([right, left])
            )
        }
    }
})
