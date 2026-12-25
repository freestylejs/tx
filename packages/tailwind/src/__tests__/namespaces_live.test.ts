// Live tier: the theme namespaces each functional root requests while Tailwind answers getCompletions,
// recorded on every edge; value and modifier namespaces are told apart by call order (two calls per suggestion group).
import { describe, expect, test } from 'vitest'
import { extractEvidence } from '../evidence/extract.ts'
import { EDGES, loadEdgeDesignSystem } from './edges.ts'

describe('recorded namespace requests', () => {
    test.each(EDGES)(
        'tailwindcss %s',
        async (edge) => {
            const { ds, version } = await loadEdgeDesignSystem(edge)
            const { namespaces } = extractEvidence(ds, {
                version,
                packageDigest: 'sha256:-',
            }).evidence
            const byRoot = new Map(
                namespaces.map((record) => [record.root, record])
            )
            expect(namespaces.filter((record) => !record.paired)).toEqual([])
            const requesting = namespaces.filter((record) =>
                record.groups.some(
                    (group) => group.values.length + group.modifiers.length > 0
                )
            )
            expect(requesting.length).toBeGreaterThan(150)
            const values = (root: string) =>
                byRoot.get(root)?.groups.flatMap((group) => group.values) ?? []
            const modifiers = (root: string) =>
                byRoot.get(root)?.groups.flatMap((group) => group.modifiers) ??
                []
            expect(values('text')).toEqual(
                expect.arrayContaining(['--text-color', '--color', '--text'])
            )
            expect(modifiers('text')).toContain('--leading')
            expect(modifiers('text')).not.toContain('--text')
            expect(values('bg')).toEqual(
                expect.arrayContaining(['--background-color', '--color'])
            )
            expect(values('p')).toEqual([
                '--padding',
                '--spacing',
                ...(values('p').length > 2 ? ['--padding', '--spacing'] : []),
            ])
            expect(values('shadow')).toEqual(
                expect.arrayContaining([
                    '--box-shadow-color',
                    '--color',
                    '--shadow',
                ])
            )
        },
        60_000
    )

    test('a project @utility with --value(--tab-size-*) requests its namespace', async () => {
        const { ds, version } = await loadEdgeDesignSystem(
            '4.3.5',
            '@import "tailwindcss";\n@theme { --tab-size-github: 8; }\n@utility tab-* { tab-size: --value(--tab-size-*, integer); }\n'
        )
        const { namespaces, catalogue } = extractEvidence(ds, {
            version,
            packageDigest: 'sha256:-',
        }).evidence
        const tab = namespaces.find((record) => record.root === 'tab')
        expect(tab?.groups.flatMap((group) => group.values)).toContain(
            '--tab-size'
        )
        expect(catalogue.some((entry) => entry.name === 'tab-github')).toBe(
            true
        )
    }, 30_000)
})
