/**
 * Bundles (keys-and-merging §4.7, TX1211): two classes of one array value collide when, at one target and condition, in
 * some writing mode, they set a longhand or helper variable to different values, unless one links to what only the
 * other writes, a reset modifier is certified to win, or one strictly narrows the other and wins the cascade on the
 * installed Tailwind's order. Facts come from Level 1 knowledge over declarations written as Tailwind 4.3 emits them.
 */
import assert from 'node:assert/strict'
import {
    BundleCheck,
    type BundleCollision,
    LevelOneKnowledge,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { CORE, cls, state } from './support/evidence.ts'

const DIVIDE = ':where(& > :not(:last-child))'
const STOPS =
    'var(--tw-gradient-via-stops, var(--tw-gradient-position), var(--tw-gradient-from) var(--tw-gradient-from-position), var(--tw-gradient-to) var(--tw-gradient-to-position))'

const knowledge = new LevelOneKnowledge(
    state([
        ...CORE,
        cls('p-2', [['padding', 'calc(var(--spacing) * 2)']]),
        cls('px-4', [['padding-inline', 'calc(var(--spacing) * 4)']]),
        cls('ps-4', [['padding-inline-start', 'calc(var(--spacing) * 4)']]),
        cls('pl-2', [['padding-left', 'calc(var(--spacing) * 2)']]),
        cls('shadow-lg', [
            [
                '--tw-shadow',
                '0 10px 15px -3px var(--tw-shadow-color, rgb(0 0 0 / 0.1))',
            ],
            [
                'box-shadow',
                'var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow)',
            ],
        ]),
        cls('from-red-500', [
            ['--tw-gradient-from', 'var(--color-red-500)'],
            ['--tw-gradient-stops', STOPS],
        ]),
        cls('via-white', [
            ['--tw-gradient-via', 'var(--color-white)'],
            [
                '--tw-gradient-via-stops',
                'var(--tw-gradient-position), var(--tw-gradient-from) var(--tw-gradient-from-position), var(--tw-gradient-via) var(--tw-gradient-via-position), var(--tw-gradient-to) var(--tw-gradient-to-position)',
            ],
            ['--tw-gradient-stops', 'var(--tw-gradient-via-stops)'],
        ]),
        cls('bg-linear-to-r', [
            ['--tw-gradient-position', 'to right in oklab'],
            ['background-image', 'linear-gradient(var(--tw-gradient-stops))'],
        ]),
        cls('divide-x-2', [
            ['--tw-divide-x-reverse', '0', [DIVIDE]],
            ['border-inline-style', 'var(--tw-border-style)', [DIVIDE]],
            [
                'border-inline-start-width',
                'calc(2px * var(--tw-divide-x-reverse))',
                [DIVIDE],
            ],
            [
                'border-inline-end-width',
                'calc(2px * calc(1 - var(--tw-divide-x-reverse)))',
                [DIVIDE],
            ],
        ]),
        cls('divide-x-reverse', [['--tw-divide-x-reverse', '1', [DIVIDE]]]),
        cls('container-md', [
            ['max-width', '28rem', ['@media (width >= 40rem)']],
        ]),
        cls('max-w-sm', [['max-width', 'var(--container-sm)']]),
        cls('linked-inline', [
            ['--card-inline', '2rem'],
            ['inline-size', 'var(--card-inline)'],
        ]),
        cls('linked-font', [
            ['--card-font', 'small-caps'],
            ['font-variant', 'var(--card-font)'],
        ]),
        cls('direct-caps', [['font-variant-caps', 'normal']]),
        cls('linked-width', [
            ['--card-width', '2rem'],
            ['width', 'var(--card-width)'],
        ]),
        cls('mixed-width', [
            ['--mixed-width', '2rem'],
            ['width', 'var(--mixed-width)'],
            ['inline-size', '3rem'],
        ]),
        cls('linked-block', [
            ['--card-block', '2rem'],
            ['block-size', 'var(--card-block)'],
        ]),
    ])
)

/** The bundle's classes, in Tailwind's order as `order` lists them (a `getClassOrder` over the bundle). */
function check(
    written: readonly string[],
    order: readonly string[] = written
): BundleCollision[] {
    const members = written.map((candidate) => {
        const important = candidate.endsWith('!')
        const base = important ? candidate.slice(0, -1) : candidate
        const fact = knowledge.fact(base)
        assert.ok(fact, base)
        return { candidate, fact, important }
    })
    return new BundleCheck((candidate) => {
        const at = order.indexOf(candidate)
        return at < 0 ? null : BigInt(at)
    }).collisions(members)
}

const reasons = (collisions: readonly BundleCollision[]) =>
    collisions.map((collision) => [
        collision.first,
        collision.second,
        collision.reason,
        collision.property,
    ])

describe('two classes of one bundle', () => {
    test('physical conflicts include linked logical and reset declarations', () => {
        assert.equal(check(['linked-inline', 'w-8']).length, 1)
        assert.equal(check(['linked-font!', 'direct-caps']).length, 1)
        assert.deepEqual(check(['linked-inline', 'linked-width']), [])
        assert.deepEqual(check(['linked-inline', 'linked-block']), [])
        assert.equal(check(['mixed-width', 'linked-width']).length, 1)
    })
    test('competing on one longhand collide in either written order', () => {
        assert.deepEqual(reasons(check(['p-4', 'p-2'])), [
            ['p-4', 'p-2', 'competes', 'paddingBottom'],
        ])
        assert.deepEqual(reasons(check(['p-2', 'p-4'])), [
            ['p-2', 'p-4', 'competes', 'paddingBottom'],
        ])
    })

    test('a logical and a physical side compete in the writing modes they share (ps-4, pl-2)', () => {
        assert.deepEqual(reasons(check(['ps-4', 'pl-2'])), [
            ['ps-4', 'pl-2', 'competes', 'paddingLeft'],
        ])
    })

    test('the same value is no collision (p-4, px-4)', () => {
        assert.deepEqual(check(['p-4', 'px-4']), [])
    })

    test('a narrower class that sorts after the wider one refines it; sorting before, it cannot win', () => {
        assert.deepEqual(check(['p-4', 'pt-2'], ['p-4', 'pt-2']), [])
        assert.deepEqual(check(['pt-2', 'p-4'], ['p-4', 'pt-2']), [])
        assert.deepEqual(reasons(check(['p-4', 'pt-2'], ['pt-2', 'p-4'])), [
            ['p-4', 'pt-2', 'unbeaten', 'paddingTop'],
        ])
        assert.deepEqual(check(['size-4', 'w-8'], ['size-4', 'w-8']), [])
    })

    test('importance decides before order: p-4! with pt-2 collides, p-4 with pt-2! does not', () => {
        const unbeaten = check(['p-4!', 'pt-2'], ['p-4!', 'pt-2'])
        assert.deepEqual(reasons(unbeaten), [
            ['p-4!', 'pt-2', 'unbeaten', 'paddingTop'],
        ])
        assert.equal(unbeaten[0]!.narrower, 'pt-2')
        assert.deepEqual(check(['p-4', 'pt-2!'], ['pt-2!', 'p-4']), [])
    })

    test('without an order from Tailwind no narrowing is certified', () => {
        assert.deepEqual(reasons(check(['p-4', 'pt-2'], [])), [
            ['p-4', 'pt-2', 'unbeaten', 'paddingTop'],
        ])
    })

    test('two layers of one composed box-shadow are accepted; two shadows write one helper variable', () => {
        assert.deepEqual(check(['shadow-sm', 'ring-1', 'ring-black']), [])
        assert.deepEqual(reasons(check(['shadow-sm', 'shadow-lg'])), [
            ['shadow-sm', 'shadow-lg', 'competes', '--tw-shadow'],
        ])
    })

    test('a link: one reads a custom property only the other writes (from-*, via-*, bg-linear-*)', () => {
        assert.deepEqual(check(['from-red-500', 'via-white']), [])
        assert.deepEqual(check(['bg-linear-to-r', 'from-red-500']), [])
    })

    test('a reset modifier is accepted when the writer is certified to win', () => {
        assert.deepEqual(
            check(
                ['divide-x-2', 'divide-x-reverse'],
                ['divide-x-2', 'divide-x-reverse']
            ),
            []
        )
    })

    test('declarations under different conditions never collide', () => {
        assert.deepEqual(check(['container-md', 'max-w-sm']), [])
    })

    test('a class written twice is one class', () => {
        assert.deepEqual(check(['p-4', 'p-4']), [])
    })
})
