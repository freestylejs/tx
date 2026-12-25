import type { CatalogueSummary } from '@tailwind-x/model'
import { expect, test } from 'vitest'
import { catalogueOf } from '../queries/candidate_query.ts'

test('the catalogue retains typegen’s membership, applies stylesheet positions and offers static variants', async () => {
    const summary: CatalogueSummary = {
        tailwind: { version: '4.3.5', packageDigest: 'package' },
        digest: 'catalogue',
        prefix: null,
        classes: [
            { name: 'pt-4', key: 'padding', modifiers: null },
            { name: 'no-emit', key: null, modifiers: null },
            { name: 'p-4', key: 'padding', modifiers: null },
            { name: 'group', key: 'utilities', modifiers: null },
            { name: 'peer', key: 'utilities', modifiers: null },
        ],
        modifierLists: [],
        admissionSignatures: [],
        propertyLists: [],
        examples: [],
        variants: [
            {
                name: 'hover',
                kind: 'static',
                order: 0,
                segments: ['hover'],
                themeNamespaces: [],
            },
            {
                name: 'missing',
                kind: 'static',
                order: 1,
                segments: [],
                themeNamespaces: [],
            },
            {
                name: 'aria',
                kind: 'functional',
                order: 2,
                segments: ['aria-busy'],
                themeNamespaces: [],
            },
        ],
        namespaces: [],
        variantTargets: [],
    }
    const answer = await catalogueOf(summary, async (names) => {
        expect(names).toEqual(['pt-4', 'p-4', 'group', 'peer'])
        return [12, 2, null, null]
    })
    expect(answer.classes).toEqual(['p-4', 'pt-4', 'group', 'peer'])
    expect(answer.variants).toEqual(['hover'])
    expect(Object.isFrozen(answer.classes)).toBe(true)
    expect(Object.isFrozen(answer.variants)).toBe(true)
})
