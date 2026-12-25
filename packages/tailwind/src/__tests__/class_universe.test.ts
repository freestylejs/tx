// The class universe (live tier, every edge): the classes Tailwind compiles and its own list leaves out are in the
// evidence, what it lists and prints nothing for is not, and a project's theme moves both.
import type { TailwindEvidence } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import { compileClasses, emitsCss } from '../evidence/catalogue.ts'
import { extractEvidence } from '../evidence/extract.ts'
import { LevelTwoExtractor } from '../evidence/level_two.ts'
import { rootValuesOf } from '../evidence/root_values.ts'
import { EDGES, type Edge, loadEdgeDesignSystem } from './edges.ts'

const TAILWIND = '@import "tailwindcss";\n'
const PACKAGE = (version: string) => ({ version, packageDigest: 'sha256:-' })

async function levelOneOf(
    edge: Edge,
    css = TAILWIND
): Promise<TailwindEvidence> {
    const { ds, version } = await loadEdgeDesignSystem(edge, css)
    return extractEvidence(ds, PACKAGE(version)).evidence
}

const namesOf = (evidence: TailwindEvidence): ReadonlySet<string> =>
    new Set(evidence.catalogue.map((entry) => entry.name))

/** A value-less root, theme values of a root Tailwind lists nothing for, and a word the root handles in code. */
const UNLISTED = [
    'rounded',
    'rounded-t',
    'blur',
    'drop-shadow',
    'filter',
    'flex-grow',
    '-bg-conic',
    'max-w-screen-md',
    'filter-none',
    'backdrop-filter-none',
    'break-words',
    'bg-gradient-to-r',
    'max-w-screen',
]

/** The classes of a project state, as Level 2 derives them from its Level 1. */
async function projectNames(
    edge: Edge,
    theme: string
): Promise<ReadonlySet<string>> {
    const levelOne = await levelOneOf(edge)
    const { ds, version } = await loadEdgeDesignSystem(edge, TAILWIND + theme)
    const { evidence } = new LevelTwoExtractor(levelOne).extract(
        ds,
        PACKAGE(version)
    )
    const names = new Set(namesOf(levelOne))
    for (const name of evidence.removed) names.delete(name)
    for (const entry of evidence.classes) names.add(entry.name)
    return names
}

describe.each(EDGES)('tailwindcss %s', { timeout: 120_000 }, (edge: Edge) => {
    test('names the classes the completion list leaves out', async () => {
        const names = namesOf(await levelOneOf(edge))
        expect(UNLISTED.filter((name) => !names.has(name))).toEqual([])
        expect([...names].filter((name) => /--/u.test(name))).toEqual([])
    })

    test('every class it names prints CSS, and nothing it leaves aside does', async () => {
        const evidence = await levelOneOf(edge)
        const { ds } = await loadEdgeDesignSystem(edge)
        const names = [...namesOf(evidence)]
        const printed = ds.candidatesToCss(names)
        expect(names.filter((_name, index) => !printed[index])).toEqual([])
        const tried = evidence.attempts.map((entry) => entry.name)
        const none = ds.candidatesToCss(tried)
        expect(tried.filter((_name, index) => none[index])).toEqual([])
        expect(tried).toContain('inset-shadow')
    })

    test('under a theme prefix every name carries it', async () => {
        const names = namesOf(
            await levelOneOf(edge, '@import "tailwindcss" prefix(tw);')
        )
        expect(UNLISTED.filter((name) => !names.has(`tw:${name}`))).toEqual([])
        expect([...names].filter((name) => !name.startsWith('tw:'))).toEqual([])
    })

    test('a project theme adds, enables and removes classes', async () => {
        const added = await projectNames(
            edge,
            '@theme { --breakpoint-tablet: 61rem; --inset-shadow: 0 1px 3px black; }'
        )
        expect(added.has('max-w-screen-tablet')).toBe(true)
        expect(added.has('inset-shadow')).toBe(true)
        const reset = await projectNames(
            edge,
            '@theme { --radius-*: initial; }'
        )
        expect(reset.has('rounded')).toBe(false)
        expect(reset.has('rounded-md')).toBe(false)
        expect(reset.has('blur')).toBe(true)
        const own = await projectNames(
            edge,
            '@theme { --*: initial; --radius: 9px; }'
        )
        expect(own.has('rounded')).toBe(true)
        expect(own.has('rounded-md')).toBe(false)
        expect(own.has('filter-none')).toBe(true)
    })

    test('a root teaches its own namespaces and words, and its unknown value compiles to nothing', async () => {
        const { ds } = await loadEdgeDesignSystem(edge)
        const values = new Map(
            rootValuesOf(ds).map((record) => [record.root, record])
        )
        expect(values.get('max-w-screen')?.namespaces ?? []).toEqual(
            expect.arrayContaining(['--breakpoint'])
        )
        expect(values.get('filter')?.words).toContain('none')
        expect(
            compileClasses(ds, ['rounded-tx-no-such-value']).some(emitsCss)
        ).toBe(false)
    })
})

test('a registration without a readable function teaches no word', async () => {
    const { ds } = await loadEdgeDesignSystem('4.3.5')
    const bound = {
        ...ds,
        theme: ds.theme,
        utilities: {
            keys: (kind: 'functional' | 'static') => ds.utilities.keys(kind),
            getCompletions: (root: string) => ds.utilities.getCompletions(root),
            get: () => [
                { kind: 'functional', compileFn: Math.max },
                { kind: 'functional' },
                { kind: 'static', compileFn: () => 'none' },
                null,
            ],
        },
    }
    expect(rootValuesOf(bound).flatMap((record) => record.words)).toEqual([])
})
