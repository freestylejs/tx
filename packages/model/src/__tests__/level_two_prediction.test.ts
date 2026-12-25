import assert from 'node:assert/strict'
import {
    type CatalogueClass,
    insertIntoOrder,
    LevelTwoPredictor,
    levelOneRank,
    ORDER_SCALE,
    type StateOutline,
    type TailwindEvidence,
    type ThemeEntryRecord,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { cls, state } from './support/evidence.ts'

const reads = (
    entry: CatalogueClass,
    themeKeys: readonly string[],
    themeNamespaces: readonly string[] = []
): CatalogueClass => ({ ...entry, themeKeys, themeNamespaces })

const theme = (key: string, value: string): ThemeEntryRecord => ({
    key,
    value,
    options: [],
})

const THEME = [
    theme('--color-red-500', 'oklch(63.7% 0.237 25.331)'),
    theme('--text-lg', '1.125rem'),
    theme('--text-lg--line-height', 'calc(1.75 / 1.125)'),
    theme('--breakpoint-sm', '40rem'),
    theme('--radius', '0.25rem'),
    theme('--spacing', '0.25rem'),
]

const LEVEL_ONE: TailwindEvidence = {
    ...state([
        reads(
            cls('bg-red-500', [['background-color', 'var(--color-red-500)']]),
            ['--background-color-red-500', '--color-red-500']
        ),
        reads(cls('text-lg', [['font-size', 'var(--text-lg)']]), [
            '--text-lg',
            '--text-lg--line-height',
            '--text-lg--letter-spacing',
        ]),
        reads(
            cls('container', [['width', '100%']], {
                parse: { kind: 'static', root: 'container', hasValue: false },
            }),
            [],
            ['--breakpoint']
        ),
        // A bare root that looks up its namespace's own key; `transition` names
        // `var(--default-transition-duration)` literally and makes no lookup (Tailwind 4.0–4.3).
        reads(
            cls('rounded', [['border-radius', 'var(--radius)']]),
            ['--radius'],
            []
        ),
        cls('transition', [
            [
                'transition-duration',
                'var(--tw-duration, var(--default-transition-duration))',
            ],
        ]),
        reads(cls('p-4', [['padding', 'calc(var(--spacing) * 4)']]), [
            '--padding-4',
            '--spacing-4',
            '--spacing',
        ]),
        cls('truncate', [['overflow', 'hidden']]),
    ]),
    theme: THEME,
    utilities: [
        { name: 'bg', registrations: 1 },
        { name: 'container', registrations: 1 },
        { name: 'p', registrations: 1 },
        { name: 'rounded', registrations: 1 },
        { name: 'text', registrations: 1 },
        { name: 'transition', registrations: 1 },
        { name: 'truncate', registrations: 1 },
    ],
}

const outline = (evidence: TailwindEvidence): StateOutline => ({
    tailwind: evidence.tailwind,
    prefix: evidence.prefix,
    important: evidence.important,
    predictable: evidence.predictable,
    theme: evidence.theme,
    namespaces: evidence.namespaces,
    utilities: evidence.utilities,
    classes: evidence.catalogue.map(({ name }) => name),
})

const BASE = outline(LEVEL_ONE)
const predictor = new LevelTwoPredictor(LEVEL_ONE)
const withTheme = (entries: readonly ThemeEntryRecord[]): StateOutline => ({
    ...BASE,
    theme: entries,
})

describe('LevelTwoPredictor (architecture §4.3): a class recompiles only when an input of its compile changed', () => {
    test('plain Tailwind predicts nothing', () => {
        assert.deepEqual(predictor.predict(BASE), {
            compile: [],
            removed: [],
            everything: false,
            declared: [],
        })
    })

    test('a name Level 1 emits nothing for: compiled when the project sets a key its compile looked up, never removed', () => {
        const shadow = { name: 'inset-shadow', themeKeys: ['--inset-shadow'] }
        const levelOne: TailwindEvidence = {
            ...LEVEL_ONE,
            attempts: [{ ...shadow, themeNamespaces: [] }],
        }
        const proposing: StateOutline = {
            ...BASE,
            classes: [...BASE.classes, 'inset-shadow'],
        }
        const own = new LevelTwoPredictor(levelOne)
        assert.deepEqual(own.predict(proposing).compile, [])
        assert.deepEqual(
            own.predict({
                ...proposing,
                theme: [...THEME, theme('--inset-shadow', '0 1px black')],
            }).compile,
            ['inset-shadow']
        )
        assert.deepEqual(own.predict(BASE).removed, [])
    })

    test('a theme prefix: entries carry it, lookups do not', () => {
        const prefixed = (entries: readonly ThemeEntryRecord[]) =>
            entries.map((entry) => ({
                ...entry,
                key: `--tw-${entry.key.slice(2)}`,
            }))
        const named = (name: string) => `tw:${name}`
        const levelOne: TailwindEvidence = {
            ...LEVEL_ONE,
            prefix: 'tw',
            theme: prefixed(THEME),
            catalogue: LEVEL_ONE.catalogue.map((entry) => ({
                ...entry,
                name: named(entry.name),
            })),
        }
        const result = new LevelTwoPredictor(levelOne).predict({
            ...outline(levelOne),
            theme: prefixed(
                THEME.map((entry) =>
                    entry.key === '--radius'
                        ? { ...entry, value: '9px', options: ['inline'] }
                        : entry
                )
            ),
        })
        assert.deepEqual(result.compile, ['tw:rounded'])
        assert.equal(result.everything, false)
    })

    test('a changed theme value: exactly the classes that looked it up', () => {
        const result = predictor.predict(
            withTheme(
                THEME.map((entry) =>
                    entry.key === '--color-red-500'
                        ? { ...entry, value: 'red' }
                        : entry
                )
            )
        )
        assert.deepEqual(result.compile, ['bg-red-500'])
    })

    test('a key added that a class looked up and missed: that class (`--background-color-red-500`, a sub-key)', () => {
        assert.deepEqual(
            predictor.predict(
                withTheme([
                    ...THEME,
                    theme('--background-color-red-500', 'pink'),
                ])
            ).compile,
            ['bg-red-500']
        )
        assert.deepEqual(
            predictor.predict(
                withTheme([
                    ...THEME,
                    theme('--text-lg--letter-spacing', '0.01em'),
                ])
            ).compile,
            ['text-lg']
        )
    })

    test('a static class that enumerates a namespace (container, breakpoints); a bare root that reads its key; a literal var() is no read', () => {
        assert.deepEqual(
            predictor.predict(
                withTheme([...THEME, theme('--breakpoint-3xl', '120rem')])
            ).compile,
            ['container']
        )
        assert.deepEqual(
            predictor.predict(
                withTheme(THEME.filter((entry) => entry.key !== '--radius'))
            ).compile,
            ['rounded']
        )
        assert.deepEqual(
            predictor.predict(
                withTheme([
                    ...THEME,
                    theme('--default-transition-duration', '300ms'),
                ])
            ).compile,
            []
        )
    })

    test('changed @theme options are a change (inline)', () => {
        const inline = THEME.map((entry) =>
            entry.key === '--spacing'
                ? { ...entry, options: ['inline' as const] }
                : entry
        )
        assert.deepEqual(predictor.predict(withTheme(inline)).compile, ['p-4'])
    })

    test('a name or root registered again (@utility, a plugin) recompiles its classes; a new class is compiled', () => {
        const result = predictor.predict({
            ...BASE,
            utilities: BASE.utilities.map((entry) =>
                entry.name === 'truncate' || entry.name === 'p'
                    ? { ...entry, registrations: 2 }
                    : entry
            ),
            classes: [...BASE.classes, 'tab-4'],
        })
        assert.deepEqual(result.compile, ['p-4', 'tab-4', 'truncate'])
    })

    test('the names registered again are declared (adapter-only trust reads them); a theme change declares nothing', () => {
        const result = predictor.predict({
            ...BASE,
            utilities: [
                ...BASE.utilities.map((entry) =>
                    entry.name === 'p' ? { ...entry, registrations: 2 } : entry
                ),
                { name: 'tab', registrations: 1 },
            ],
        })
        assert.deepEqual(result.declared, ['p', 'tab'])
        const themed = predictor.predict(
            withTheme(
                THEME.map((entry) =>
                    entry.key === '--color-red-500'
                        ? { ...entry, value: 'red' }
                        : entry
                )
            )
        )
        assert.deepEqual(themed.declared, [])
        assert.equal(
            predictor.predict({ ...BASE, predictable: false }).declared,
            null
        )
        assert.deepEqual(
            predictor.predict({ ...BASE, prefix: 'tw' }).declared,
            []
        )
    })

    test('a root the project registers recompiles every name that continues it: a longer root, a negative name, a prefix', () => {
        const longer = (evidence: TailwindEvidence) => ({
            ...outline(evidence),
            utilities: [
                ...evidence.utilities,
                { name: 'bg-red', registrations: 1 },
                { name: 'm', registrations: 1 },
            ],
        })
        const withNegative: TailwindEvidence = {
            ...LEVEL_ONE,
            catalogue: [
                ...LEVEL_ONE.catalogue,
                cls('-m-4', [['margin', 'calc(var(--spacing) * -4)']]),
            ],
        }
        // `bg-red-500` parses first under `bg`; `@utility bg-red-*` can still change its CSS.
        assert.deepEqual(
            new LevelTwoPredictor(withNegative).predict(longer(withNegative))
                .compile,
            ['-m-4', 'bg-red-500']
        )
        const prefixed: TailwindEvidence = {
            ...LEVEL_ONE,
            prefix: 'tw',
            catalogue: LEVEL_ONE.catalogue.map((entry) => ({
                ...entry,
                name: `tw:${entry.name}`,
            })),
        }
        assert.deepEqual(
            new LevelTwoPredictor(prefixed).predict(longer(prefixed)).compile,
            ['tw:bg-red-500']
        )
        // A root is matched whole, at a `-`: `p` registered again leaves `pt-2` and `place-items-center` alone.
        const padded: TailwindEvidence = {
            ...LEVEL_ONE,
            catalogue: [
                ...LEVEL_ONE.catalogue,
                cls('pt-2', [['padding-top', 'calc(var(--spacing) * 2)']]),
                cls('place-items-center', [['place-items', 'center']]),
            ],
        }
        assert.deepEqual(
            new LevelTwoPredictor(padded).predict({
                ...outline(padded),
                utilities: padded.utilities.map((entry) =>
                    entry.name === 'p' ? { ...entry, registrations: 2 } : entry
                ),
            }).compile,
            ['p-4']
        )
    })

    test('a removed class is reported; prefix, important or unrecorded reads recompile everything', () => {
        const removed = predictor.predict({
            ...BASE,
            classes: BASE.classes.filter((name) => name !== 'truncate'),
        })
        assert.deepEqual(removed.removed, ['truncate'])
        for (const project of [
            { ...BASE, important: true },
            { ...BASE, prefix: 'tw' },
            { ...BASE, predictable: false },
        ]) {
            const result = predictor.predict(project)
            assert.equal(result.everything, true)
            assert.equal(result.compile.length, BASE.classes.length)
        }
    })
})

describe('insertIntoOrder: recompiled classes take their place among the classes that keep theirs', () => {
    // The project's order is alphabetical here; Level 1 ranks are 0, 1, 2, ...
    const kept = ['b', 'd', 'f', 'h'].map((name, index) => ({
        name,
        rank: BigInt(index),
    }))
    let comparisons = 0
    const compare = (left: string, right: string) => {
        comparisons += 1
        return left < right ? -1 : 1
    }

    test('ranks interleave exactly as a full sort would place them', () => {
        const ranks = insertIntoOrder(kept, ['a', 'c', 'e', 'e2', 'z'], compare)
        const all = new Map<string, bigint>([
            ...kept.map(
                ({ name, rank }) => [name, levelOneRank(rank)] as const
            ),
            ...ranks,
        ])
        const sorted = [...all]
            .sort((left, right) => (left[1] < right[1] ? -1 : 1))
            .map(([name]) => name)
        assert.deepEqual(sorted, ['a', 'b', 'c', 'd', 'e', 'e2', 'f', 'h', 'z'])
        assert.ok((ranks.get('a') ?? 0n) < ORDER_SCALE)
    })

    test('few insertions among many classes cost few comparisons (galloping)', () => {
        const many = Array.from({ length: 20_000 }, (_, index) => ({
            name: `k${String(index).padStart(6, '0')}`,
            rank: BigInt(index),
        }))
        comparisons = 0
        const ranks = insertIntoOrder(many, ['k010000x', 'k019999x'], compare)
        assert.ok(comparisons < 80, `${comparisons} comparisons`)
        assert.ok((ranks.get('k010000x') ?? 0n) > levelOneRank(10_000n))
        assert.ok((ranks.get('k010000x') ?? 0n) < levelOneRank(10_001n))
    })
})
