// `referencedVariables` (by value) and `entryDeclarations` (by entry) share their answers, so an answer is frozen;
// and a memo never changes an answer: a warmed instance and a fresh one (cold memos, the other order) agree.
import assert from 'node:assert/strict'
import {
    type AstEntry,
    entryDeclarations,
    referencedVariables,
} from '@tailwind-x/model'
import { describe, test, vi } from 'vitest'

const VALUES = [
    'calc(var(--spacing) * 4)',
    'var(--tw-leading, var(--text-lg--line-height))',
    'var(--tw-inset-shadow), var(--tw-ring-shadow), var(--tw-shadow)',
    'var( --a ) var(--b,var(--a))',
    '100%',
    '',
]

const entries = (): AstEntry[] => [
    {
        top: 'rule',
        topSelector: null,
        declarations: [
            {
                property: 'padding',
                value: VALUES[0]!,
                important: false,
                path: [],
            },
            {
                property: 'color',
                value: 'red',
                important: true,
                path: ['&:hover', '@media (width >= 40rem)'],
            },
            { property: 'margin', value: '', important: false, path: [] },
        ],
    },
    {
        top: 'rule',
        topSelector: ':where(& > :not(:last-child))',
        declarations: [
            {
                property: '--tw-space-y-reverse',
                value: '0',
                important: false,
                path: [],
            },
        ],
    },
]

type Model = typeof import('@tailwind-x/model')

function answers(
    model: Model,
    values: readonly string[],
    list: readonly AstEntry[]
) {
    return {
        variables: values.map((value) => [...model.referencedVariables(value)]),
        placed: list.map((entry) =>
            model
                .entryDeclarations(entry)
                .map((declaration) => ({ ...declaration }))
        ),
    }
}

describe('memoized declaration functions', () => {
    test('a shared answer is frozen; the next call answers the same object', () => {
        const reads = referencedVariables(VALUES[1]!)
        assert.deepEqual([...reads], ['--tw-leading', '--text-lg--line-height'])
        assert.ok(Object.isFrozen(reads))
        assert.throws(() => (reads as string[]).push('--x'), TypeError)
        assert.equal(referencedVariables(VALUES[1]!), reads)
        const [entry] = entries()
        const placed = entryDeclarations(entry!)
        assert.ok(Object.isFrozen(placed) && Object.isFrozen(placed[0]))
        assert.throws(() => {
            ;(placed[0] as { value: string }).value = 'x'
        }, TypeError)
        assert.equal(entryDeclarations(entry!), placed)
        // The empty value says nothing.
        assert.deepEqual(
            placed.map((d) => d.property),
            ['padding', 'color']
        )
    })

    test('a warmed instance answers exactly what a fresh one answers', async () => {
        const warmed = answers(
            await import('@tailwind-x/model'),
            VALUES,
            entries()
        )
        vi.resetModules()
        const fresh: Model = await import('@tailwind-x/model')
        assert.notEqual(fresh.referencedVariables, referencedVariables)
        const cold = answers(fresh, VALUES.toReversed(), entries().toReversed())
        assert.deepEqual(cold.variables.toReversed(), warmed.variables)
        assert.deepEqual(cold.placed.toReversed(), warmed.placed)
    })
})
