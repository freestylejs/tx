import { LevelOneKnowledge, rankUnsafeFlag } from '@tailwind-x/model'
import { expect, test, vi } from 'vitest'
import { loadEdgeWithCompiler } from '../__tests__/edges.ts'
import { extractEvidence } from '../evidence/extract.ts'
import { FactResolver } from './facts.ts'

test.each(['4.0.0', '4.3.5'] as const)(
    'derived facts share one order query without changing their flags on %s',
    async (edge) => {
        const { ds, version, compile } = await loadEdgeWithCompiler(edge)
        const knowledge = new LevelOneKnowledge(
            extractEvidence(ds, { version, packageDigest: 'sha256:-' }).evidence
        )
        const candidates = [
            'p-13',
            'px-13',
            'py-13',
            'p-[19px]',
            'size-13',
            'w-13',
            'bg-linear-15/oklch',
            'bg-linear-15/srgb',
            'hover:bg-linear-15/oklch',
            'p-4',
            'group',
            'bg-red-550',
        ]
        // Use the installed compiler’s real CSS: this test protects routing, deduplication,
        // non-emitting candidates and immutability, not a synthetic declaration match.
        const css = (await compile()).build(['p-4'])
        const p4 = css.match(/\.p-4\s*\{[^}]*\}/u)?.[0]
        expect(p4).toBeDefined()
        const ruleSource = {
            queryRules: vi.fn<
                (
                    names: readonly string[]
                ) => Promise<Record<string, string | null>>
            >(async (names) =>
                Object.fromEntries(
                    names.map((name) => [
                        name,
                        name === 'p-4' ? (p4 ?? null) : null,
                    ])
                )
            ),
        }
        const serial = new FactResolver(ds, knowledge, ruleSource)
        const expected = Object.fromEntries(
            candidates.flatMap((name) =>
                Object.entries(serial.answers([name], true))
            )
        )
        expect(expected['bg-linear-15/oklch']?.ok).toBe(true)
        expect(knowledge.fact('bg-linear-15/oklch')).toBeUndefined()
        const order = vi.spyOn(ds, 'getClassOrder')
        try {
            const batch = new FactResolver(ds, knowledge, ruleSource)
            expect(batch.answers([...candidates, 'p-13'], true)).toEqual(
                expected
            )
            expect(order).toHaveBeenCalledTimes(1)
            const names = order.mock.calls[0]?.[0] ?? []
            expect(new Set(names).size).toBe(names.length)
            // A derived base is ordered unless the rank-scope proof already flags its footprint.
            const gradient = expected['bg-linear-15/oklch']
            const unsafe =
                gradient?.ok === true ? rankUnsafeFlag(gradient.used.fact) : -1
            expect(unsafe).not.toBe(-1)
            expect(names.includes('bg-linear-15/oklch')).toBe(unsafe === 0)
            expect(names).toContain('p-13')
            expect(batch.answers(candidates, true)).toEqual(expected)
            expect(order).toHaveBeenCalledTimes(1)
            // The real committed sheet
            // supplies p-4; only the unused emitting candidate goes to the query source.
            const committed = { css, candidates: ['p-4'] }
            const firstRules = await batch.rules(
                ['p-4', 'p-9', 'p-banana', 'p-4'],
                committed
            )
            const secondRules = await batch.rules(
                ['p-4', 'p-9', 'p-banana'],
                committed
            )
            expect(firstRules).toEqual(secondRules)
            expect(firstRules['p-4']).toContain('.p-4')
            expect(firstRules['p-banana']).toBeNull()
            expect(Object.isFrozen(firstRules)).toBe(true)
            expect(ruleSource.queryRules).toHaveBeenCalledTimes(2)
            expect(
                ruleSource.queryRules.mock.calls.map(([requested]) => requested)
            ).toEqual([['p-9'], ['p-9']])
        } finally {
            order.mockRestore()
        }
    },
    120_000
)
