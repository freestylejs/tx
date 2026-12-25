/** The universe oracle's vocabulary and its one exemption, over sources and themes written here. */
import { describe, expect, test } from 'vitest'
import {
    companionValues,
    isFiniteWord,
    themeSuffixes,
    wordsOfSources,
} from '../oracle/index.ts'

describe('bundle words', () => {
    test('decoded string literals, template parts, and keys, quoted or not', async () => {
        const words = await wordsOfSources([
            String.raw`
            const table = { bareword: 1, 'quoted-word': 2, [computed]: 3 }
            class Box { fieldword = 'literal-word'; methodword() { return "escaped" } }
            const text = ${'`'}template-word${'$'}{table}-joined${'`'}
            const list = 'one-word two-word,three-word'.split(' ')
            `,
        ])
        for (const word of [
            'bareword',
            'quoted-word',
            'fieldword',
            'methodword',
            'literal-word',
            'escaped',
            'template-word',
            'joined',
            'one-word',
            'two-word',
            'three-word',
        ])
            expect([...words]).toContain(word)
        expect(words.has('computed')).toBe(false)
    })

    test('a word in a comment or an identifier is none', async () => {
        const words = await wordsOfSources([
            '/* comment-word */ const identifierword = 1 // line-word\n',
        ])
        expect([...words]).toEqual([])
    })

    test.each([
        ['none', true],
        ['2xl', true],
        ['sm--line-height', true],
        ['1.5', false],
        ['-4', false],
        ['50%', false],
        ['1/2', false],
        ['[3px]', false],
        ['hover:x', false],
        ['x!', false],
        ['two words', false],
        ['', false],
        ['constructor', true],
        ['DEFAULT', true],
        ['default', true],
    ])('%j is a finite word: %s', (word, finite) => {
        expect(isFiniteWord(word)).toBe(finite)
    })
})

describe('theme words', () => {
    test('every suffix of a raw key, and its decimal point', () => {
        expect([...themeSuffixes('--color-red-tint')].sort()).toEqual([
            'color-red-tint',
            'red-tint',
            'tint',
        ])
        expect([...themeSuffixes('--spacing-big_5')].sort()).toEqual([
            'big.5',
            'big_5',
            'spacing-big.5',
            'spacing-big_5',
        ])
    })
})

describe('theme companions', () => {
    const keys = new Set(['--text-sm', '--text-sm--line-height', '--radius-md'])

    test('a companion Tailwind withholds from its namespace is exempt', () => {
        expect([
            ...companionValues({
                keys,
                enumerated: (namespace) =>
                    namespace === '--text' ? ['sm'] : [],
            }),
        ]).toEqual(['sm--line-height'])
    })

    test('a companion Tailwind enumerates is an obligation', () => {
        expect([
            ...companionValues({
                keys,
                enumerated: () => ['sm', 'sm--line-height'],
            }),
        ]).toEqual([])
    })

    test('an ordinary value stays an obligation when Tailwind stops enumerating it', () => {
        expect([
            ...companionValues({ keys, enumerated: () => [] }),
        ]).not.toContain('md')
    })

    test('a double dash without a theme value before it is no companion', () => {
        expect([
            ...companionValues({
                keys: new Set(['--text-sm--line-height']),
                enumerated: () => [],
            }),
        ]).toEqual([])
    })
})
