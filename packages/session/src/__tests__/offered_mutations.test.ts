/**
 * The offered = accepted rules can fail. Each row breaks one thing an agreeing observation holds, as a defect of TX or
 * of a Tailwind release would, and names the findings that must follow. The type expansion is checked on declarations of
 * the generated shape, written here.
 */
import assert from 'node:assert/strict'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import {
    aliasFindings,
    type AliasObservation,
    anchorFindings,
    type AnchorObservation,
    type ClassObservation,
    findingLines,
    forwardFindings,
    pairId,
    probeFindings,
    reverseFindings,
} from './support/offers/comparison.ts'
import { classesOf } from './support/offers/compiled_modules.ts'
import { generatedOffers } from './support/offers/generated_offers.ts'
import { guideAlias } from './support/offers/harness.ts'
import {
    answerFindings,
    differences,
    type StateFacts,
} from './support/offers/state_facts.ts'

const CLASSES: Readonly<Record<string, string>> = {
    rounded: 'borderRadius',
    'rounded-md': 'borderRadius',
    'filter-none': 'filter',
    'p-4': 'padding',
    group: 'utilities',
}

const keysOf = (classes: Readonly<Record<string, string>>) => {
    const byKey = new Map<string, Set<string>>()
    for (const [name, key] of Object.entries(classes))
        byKey.set(key, (byKey.get(key) ?? new Set()).add(name))
    return byKey
}

const agreeing = (): ClassObservation => ({
    byKey: keysOf(CLASSES),
    oracle: ['rounded', 'rounded-md', 'filter-none'].map((spelling) => ({
        spelling,
        sources: ['bundle'],
        companion: false,
    })),
    keys: new Map(Object.entries(CLASSES)),
    rejected: new Map(),
    printed: new Set(['rounded', 'rounded-md', 'filter-none', 'p-4']),
    emitted: new Set(['rounded', 'rounded-md', 'filter-none', 'p-4']),
    markers: new Set(['group']),
})

const offering = (changes: Readonly<Record<string, string | null>>) => {
    const classes = new Map(Object.entries(CLASSES))
    for (const [name, key] of Object.entries(changes))
        if (key === null) classes.delete(name)
        else classes.set(name, key)
    return keysOf(Object.fromEntries(classes))
}

const CLASS_MUTATIONS: readonly {
    readonly name: string
    readonly change: (seen: ClassObservation) => Partial<ClassObservation>
    readonly expected: readonly string[]
}[] = [
    {
        name: 'nothing changed',
        change: () => ({}),
        expected: [],
    },
    {
        name: 'a typo literal in the generated types',
        change: () => ({
            byKey: offering({ 'rounded-typoed': 'borderRadius' }),
            rejected: new Map([
                [pairId('borderRadius', 'rounded-typoed'), 'TX1202 no class'],
            ]),
        }),
        expected: [
            'rejected-offer rounded-typoed [borderRadius] (TX1202 no class)',
        ],
    },
    {
        name: 'the completion list alone: bare rounded is not offered',
        change: () => ({ byKey: offering({ rounded: null }) }),
        expected: ['omission rounded [borderRadius] (bundle)'],
    },
    {
        name: 'filter-none under padding',
        change: () => ({
            byKey: offering({ 'filter-none': 'padding' }),
            rejected: new Map([
                [pairId('padding', 'filter-none'), 'TX1203 wrong key'],
            ]),
        }),
        expected: [
            "key-drift filter-none [padding] (the compiler's key is filter)",
            'omission filter-none [filter] (bundle)',
            'rejected-offer filter-none [padding] (TX1203 wrong key)',
        ],
    },
    {
        name: 'a class offered under two keys',
        change: (seen) => ({
            byKey: new Map(seen.byKey).set(
                'padding',
                new Set(['p-4', 'filter-none'])
            ),
        }),
        expected: [
            "key-drift filter-none [padding] (the compiler's key is filter)",
        ],
    },
    {
        name: 'a listed class Tailwind prints nothing for',
        change: (seen) => ({
            printed: new Set(
                [...seen.printed].filter((name) => name !== 'p-4')
            ),
        }),
        expected: ['ghost-offer p-4 [padding] (Tailwind prints no rule)'],
    },
    {
        name: "an accepted class missing from the entry's CSS",
        change: (seen) => ({
            emitted: new Set(
                [...seen.emitted].filter((name) => name !== 'p-4')
            ),
        }),
        expected: ["lost-offer p-4 [padding] (no rule in the entry's CSS)"],
    },
    {
        name: 'a class of Tailwind the compiler refuses',
        change: (seen) => ({
            keys: new Map(
                [...seen.keys].filter(([name]) => name !== 'filter-none')
            ),
            byKey: offering({ 'filter-none': null }),
        }),
        expected: ['refused-class filter-none (bundle)'],
    },
    {
        name: 'a theme value Tailwind hides from its namespace is still an omission',
        change: (seen) => ({
            byKey: offering({ 'rounded-md': null }),
            oracle: seen.oracle.map((name) => ({
                ...name,
                sources: ['theme'],
            })),
        }),
        expected: ['omission rounded-md [borderRadius] (theme)'],
    },
    {
        name: 'an auxiliary companion is exempt',
        change: (seen) => ({
            oracle: [
                ...seen.oracle,
                {
                    spelling: 'text-sm--line-height',
                    sources: ['theme'],
                    companion: true,
                },
            ],
            keys: new Map(seen.keys).set('text-sm--line-height', 'fontSize'),
        }),
        expected: [],
    },
    {
        name: 'a companion the compiler refuses under its key is not',
        change: (seen) => ({
            oracle: [
                ...seen.oracle,
                {
                    spelling: 'text-sm--line-height',
                    sources: ['theme'],
                    companion: true,
                },
            ],
            keys: new Map(seen.keys).set('text-sm--line-height', 'fontSize'),
            rejected: new Map([
                [pairId('fontSize', 'text-sm--line-height'), 'TX1202 no class'],
            ]),
        }),
        expected: [
            'refused-class text-sm--line-height [fontSize] (TX1202 no class)',
        ],
    },
]

describe('class rules', () => {
    test.each(CLASS_MUTATIONS)('$name', ({ change, expected }) => {
        const before = agreeing()
        const seen = { ...before, ...change(before) }
        assert.deepEqual(
            findingLines([...forwardFindings(seen), ...reverseFindings(seen)]),
            expected
        )
    })
})

describe('anchors', () => {
    const agreeingAnchors = (): AnchorObservation => ({
        anchors: { rounded: 'borderRadius' },
        byKey: keysOf(CLASSES),
        keys: new Map(Object.entries(CLASSES)),
        oracle: new Set(['rounded']),
        accepts: (key, spelling) =>
            keysOf(CLASSES).get(key)?.has(spelling) === true,
    })

    test('agreeing', () => {
        assert.deepEqual(anchorFindings(agreeingAnchors()), [])
    })

    test('the compiler and the types agree on a wrong key', () => {
        const drifted = { ...CLASSES, rounded: 'padding' }
        assert.deepEqual(
            findingLines(
                anchorFindings({
                    ...agreeingAnchors(),
                    byKey: keysOf(drifted),
                    keys: new Map(Object.entries(drifted)),
                    accepts: (key, spelling) =>
                        keysOf(drifted).get(key)?.has(spelling) === true,
                })
            ),
            [
                "anchor rounded [borderRadius] (the compiler's key is padding)",
                'anchor rounded [borderRadius] (the types also take it under padding)',
                'anchor rounded [borderRadius] (the types reject it here)',
            ]
        )
    })

    test('an open form takes it under another key, or the oracle loses it', () => {
        assert.deepEqual(
            findingLines(
                anchorFindings({
                    ...agreeingAnchors(),
                    oracle: new Set(),
                    accepts: () => true,
                })
            ),
            [
                'anchor rounded [borderRadius] (the oracle does not find it)',
                'anchor rounded [borderRadius] (the types also take it under filter, padding, utilities)',
            ]
        )
    })
})

describe('open forms', () => {
    const probes = [
        { key: 'padding', spelling: 'tw:p-typoed', valid: false },
        { key: 'padding', spelling: 'tw:hover:p-4', valid: true },
    ]
    const rejected = new Map([[pairId('padding', 'tw:p-typoed'), 'TX1202']])

    test.each([
        {
            name: 'agreeing',
            accepts: (text: string) => text !== 'tw:p-typoed',
            rejected,
            expected: [],
        },
        {
            name: 'a one-colon variant form takes the installation prefix for a variant',
            accepts: (text: string) => text.includes(':'),
            rejected,
            expected: ['loose-type tw:p-typoed [padding] (the types take it)'],
        },
        {
            name: 'the compiler takes it',
            accepts: (text: string) => text !== 'tw:p-typoed',
            rejected: new Map<string, string>(),
            expected: [
                'loose-compiler tw:p-typoed [padding] (the compiler takes it)',
            ],
        },
        {
            name: 'a right form is refused by both',
            accepts: () => false,
            rejected: new Map([
                ...rejected,
                [pairId('padding', 'tw:hover:p-4'), 'TX1201'],
            ]),
            expected: [
                'rejected-offer tw:hover:p-4 [padding] (TX1201)',
                'tight-type tw:hover:p-4 [padding] (an open form)',
            ],
        },
    ])('$name', ({ accepts, rejected: found, expected }) => {
        assert.deepEqual(
            findingLines(
                probeFindings({
                    probes,
                    rejected: found,
                    accepts: (_key, spelling) => accepts(spelling),
                })
            ),
            expected
        )
    })
})

describe('aliases', () => {
    const agreeingAliases = (): AliasObservation => ({
        aliases: new Set(['$hover', '$atSm']),
        compiled: new Map([
            ['$hover', 'hover'],
            ['$atSm', '@sm'],
        ]),
        rejected: new Map(),
        segments: [
            { segment: 'hover', variant: 'hover', live: true, obliged: true },
            { segment: '@sm', variant: '@', live: true, obliged: true },
            // The same value spelled another way.
            { segment: '@-sm', variant: '@', live: true, obliged: true },
            // No alias can spell it.
            { segment: '**', variant: '**', live: true, obliged: true },
            { segment: 'data-sm', variant: 'data', live: true, obliged: false },
            { segment: 'dead', variant: 'dead', live: false, obliged: true },
        ],
        aliasOf: guideAlias,
    })

    const MUTATIONS: readonly {
        readonly name: string
        readonly change: Partial<AliasObservation>
        readonly expected: readonly string[]
    }[] = [
        { name: 'agreeing', change: {}, expected: [] },
        {
            name: 'a suggested segment that is no variant',
            change: {
                aliases: new Set(['$hover', '$atSm', '$groupNot']),
                rejected: new Map([['$groupNot', 'TX1201']]),
            },
            expected: ['dead-alias $groupNot (TX1201)'],
        },
        {
            name: 'an alias that prints nothing',
            change: { compiled: new Map([['$atSm', '@sm']]) },
            expected: [
                "dead-alias $hover (no rule in the entry's CSS)",
                'missing-alias hover (hover)',
            ],
        },
        {
            name: 'a theme value without an alias',
            change: {
                aliases: new Set(['$hover']),
                compiled: new Map([['$hover', 'hover']]),
            },
            expected: ['missing-alias @sm (@)'],
        },
    ]

    test.each(MUTATIONS)('$name', ({ change, expected }) => {
        assert.deepEqual(
            findingLines(aliasFindings({ ...agreeingAliases(), ...change })),
            expected
        )
    })

    test.each([
        ['focus-visible', '$focusVisible'],
        ['@max-sm', '$atMaxSm'],
        ['2xl', '$2xl'],
        ['**', null],
        ['[&>svg]', null],
    ])('the guide spells %s as %s', (segment, alias) => {
        assert.equal(guideAlias(segment), alias)
    })
})

describe('state facts', () => {
    const facts = (): StateFacts => ({
        types: new Map([['env.d.ts', 'a']]),
        classes: new Map([['rounded', '{}']]),
        summary: '{}',
        answers: [
            {
                candidate: 'rounded-md',
                css: 'border-radius: 9px;',
                key: 'borderRadius',
                properties: ['borderRadius'],
                modifiers: [],
                omitted: [],
            },
        ],
    })

    test('a stale file, a moved class, a digest and an answer each differ', () => {
        assert.deepEqual(differences(facts(), facts()), [])
        assert.deepEqual(
            differences(facts(), {
                types: new Map([['env.d.ts', 'b']]),
                classes: new Map([['rounded-md', '{}']]),
                summary: '{"digest":"x"}',
                answers: [],
            }),
            [
                'types env.d.ts',
                'class rounded',
                'class rounded-md',
                'summary',
                'answer rounded-md',
            ]
        )
    })

    test("an answer that is not Tailwind's own print", () => {
        const { answers } = facts()
        const printed = (value: string) => [
            `.rounded-md {\n  border-radius: ${value};\n}\n@property --x {\n  syntax: "*";\n  inherits: false;\n}\n`,
        ]
        assert.deepEqual(answerFindings(answers, printed('9px')), [])
        assert.deepEqual(answerFindings(answers, printed('var(--radius-md)')), [
            'rounded-md: border-radius: 9px;, Tailwind prints border-radius: var(--radius-md);',
        ])
        assert.deepEqual(answerFindings(answers, [null]), [
            'rounded-md: border-radius: 9px;, Tailwind prints none',
        ])
    })
})

describe('the types as TypeScript expands them', () => {
    const declarations = (radius: string, padding: string) => ({
        '.tx/types/app/schema.d.ts': `type Form = { readonly __txForm?: never }
type Scale = '1' | '2'
type Many<T> = T | readonly [T, ...T[]]
type Raw = { readonly __raw: string }
type Radius = ${radius}
type Padding = ${padding}
export interface GeneratedSchema {
    readonly Properties: {
        readonly borderRadius?: Many<Radius | (\`\${string}:\${string}\` & Form) | Raw>
        readonly padding?: Many<Padding | (\`\${string}!\` & Form)>
    }
    readonly KnownVariants: { readonly $hover: 1; readonly $atSm: 1 }
    readonly UnclassifiedUtilities: 'group' | 'peer'
}
`,
    })
    const literals = (radius: string, padding = "`${'p' | 'pt'}-${Scale}`") => {
        const offers = generatedOffers(
            tempProject(declarations(radius, padding))
        )
        return {
            offers,
            of: (key: string) => [...(offers.byKey.get(key) ?? [])].sort(),
        }
    }

    test('literals of unions and templates, never forms, arrays or raw values', () => {
        const { offers, of } = literals("'rounded' | 'rounded-md'")
        assert.deepEqual(of('borderRadius'), ['rounded', 'rounded-md'])
        assert.deepEqual(of('padding'), ['p-1', 'p-2', 'pt-1', 'pt-2'])
        assert.deepEqual(of('utilities'), ['group', 'peer'])
        assert.deepEqual([...offers.aliases].sort(), ['$atSm', '$hover'])
        assert.equal(offers.accepts('borderRadius', 'rounded'), true)
        assert.equal(offers.accepts('borderRadius', 'hover:rounded'), true)
        assert.equal(offers.accepts('borderRadius', 'p-1'), false)
        assert.equal(offers.accepts('padding', 'p-1!'), true)
        assert.equal(offers.accepts('padding', 'p-3'), false)
        assert.equal(offers.accepts('noKey', 'p-1'), false)
    })

    test('a typo literal, a dropped class and a moved class show', () => {
        const { of } = literals(
            "'rounded-md' | 'rounded-typoed'",
            "'p-1' | 'filter-none'"
        )
        assert.deepEqual(of('borderRadius'), ['rounded-md', 'rounded-typoed'])
        assert.deepEqual(of('padding'), ['filter-none', 'p-1'])
    })

    test('declarations that do not load are an error, never an empty offer', () => {
        assert.throws(
            () => generatedOffers(tempProject({ 'package.json': '{}' })),
            /the generated types do not load/u
        )
    })
})

describe("the entry's CSS", () => {
    test('escaped, prefixed and nested classes are read as an author writes them', () => {
        assert.deepEqual(
            [
                ...classesOf(
                    String.raw`.tw\:hover\:p-4 { &:hover { padding: 1rem } } @media (width >= 48rem) { .p-1\.5, .\32xl { margin: 0 } } .group:hover .\[order\:3\] { order: 3 }`
                ),
            ].sort(),
            ['2xl', '[order:3]', 'group', 'p-1.5', 'tw:hover:p-4']
        )
    })
})
