// The variants a state offers (live tier, every edge): each segment takes a class, the suggested ones that take none are
// left out, and a theme's values are there whether Tailwind suggests them or not.
import { variantAlias } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import { variantRecords } from '../evidence/variant_reads.ts'
import { EDGES, type Edge, loadEdgeDesignSystem } from './edges.ts'

async function segmentsOf(edge: Edge, css: string): Promise<string[]> {
    const { ds } = await loadEdgeDesignSystem(edge, css)
    return variantRecords(ds).flatMap((variant) => variant.segments)
}

describe.each(EDGES)('tailwindcss %s', { timeout: 120_000 }, (edge: Edge) => {
    test('every segment takes a class', async () => {
        const segments = await segmentsOf(edge, '@import "tailwindcss";')
        const { ds } = await loadEdgeDesignSystem(edge)
        const printed = ds.candidatesToCss(
            segments.map((segment) => `${segment}:p-4`)
        )
        expect(segments.filter((_segment, index) => !printed[index])).toEqual(
            []
        )
        expect(segments).toEqual(
            expect.arrayContaining([
                'hover',
                'md',
                'max-md',
                '@sm',
                'group-hover',
                'not-hover',
            ])
        )
        for (const dead of ['group-not', 'has-group', 'not-data', '@-sm'])
            expect(segments).not.toContain(dead)
    })

    test('a project theme and @custom-variant add theirs, under a prefix too', async () => {
        const css = (lead: string) =>
            `@import "tailwindcss"${lead};\n@theme { --breakpoint-tablet: 61rem; --container-card: 20rem; }\n@custom-variant busy (&[data-busy]);\n`
        for (const lead of ['', ' prefix(tw)'])
            expect(await segmentsOf(edge, css(lead))).toEqual(
                expect.arrayContaining([
                    'tablet',
                    'max-tablet',
                    '@card',
                    '@min-card',
                    'busy',
                    'group-busy',
                ])
            )
    })

    test('a segment an alias can hold has one', async () => {
        const segments = await segmentsOf(edge, '@import "tailwindcss";')
        expect(segments.map(variantAlias)).toContain('$atSm')
    })
})
