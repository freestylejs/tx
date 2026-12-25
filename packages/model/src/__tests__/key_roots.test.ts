/**
 * A key's functional roots (keys-and-merging §5): the roots variables and tokens choose among by probe. A root belongs to
 * a key when it is a `-` prefix of one of the key's classes, after the theme prefix and a leading `-`.
 */
import assert from 'node:assert/strict'
import {
    type CatalogueSummary,
    keyRoots,
    rootTemplate,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'

type Summary = Pick<CatalogueSummary, 'classes' | 'namespaces' | 'prefix'>

const summary = (
    prefix: string | null,
    classes: Readonly<Record<string, string | null>>,
    roots: readonly string[]
): Summary => ({
    prefix,
    classes: Object.entries(classes).map(([name, key]) => ({
        name,
        key,
        modifiers: null,
    })),
    namespaces: roots.map((root) => ({ root, groups: [], paired: true })),
})

describe('keyRoots', () => {
    test('every functional root that is a dash prefix of a class of the key, in UTF-8 order', () => {
        const roots = keyRoots(
            summary(
                null,
                {
                    'w-8': 'width',
                    'size-4': 'width',
                    'inset-shadow-sm': 'boxShadow',
                    'shadow-md': 'boxShadow',
                    'inset-0': 'inset',
                    'mt-4': 'margin',
                    '-mt-4': 'margin',
                    block: 'display',
                    'sr-only': null,
                },
                ['w', 'size', 'inset', 'inset-shadow', 'shadow', 'mt']
            )
        )
        assert.deepEqual(roots.get('width'), ['size', 'w'])
        // `inset` is a functional root too: its probe has key inset, so it never qualifies for boxShadow.
        assert.deepEqual(roots.get('boxShadow'), [
            'inset',
            'inset-shadow',
            'shadow',
        ])
        assert.deepEqual(roots.get('margin'), ['mt'])
        assert.equal(roots.get('display'), undefined)
    })

    test('the theme prefix is not part of a root; the template writes it back', () => {
        const roots = keyRoots(
            summary('tw', { 'tw:p-4': 'padding', 'tw:-m-2': 'margin' }, [
                'p',
                'm',
            ])
        )
        assert.deepEqual(roots.get('padding'), ['p'])
        assert.deepEqual(roots.get('margin'), ['m'])
        assert.equal(rootTemplate('tw', 'p', '--x'), 'tw:p-(--x)')
        assert.equal(rootTemplate(null, 'p', '--x'), 'p-(--x)')
    })
})
