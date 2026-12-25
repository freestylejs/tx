// Live tier: knowledge derived from real evidence. Level 1 keys equal the key snapshot (recorded on 4.0.0
// and 4.3.3) on both ends of the supported range; the stable-key rule holds on the shadcn fixture; and incremental Level 2 equals a
// from-scratch derivation of the whole project catalogue for every edit kind of architecture §4.3, each with its undo.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    type LevelTwoEvidence,
    LevelOneKnowledge,
    ProjectKnowledge,
    type TailwindEvidence,
} from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import { compileClasses, extractEvidence } from '../evidence/extract.ts'
import { LevelTwoExtractor } from '../evidence/level_two.ts'
import { type Edge, loadEdgeDesignSystem } from './edges.ts'

const FIXTURES = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../testkit/fixtures'
)
const PLUGIN = path.join(FIXTURES, 'plugins/tab_size.mjs')
const TAILWIND = '@import "tailwindcss";\n'
const PACKAGE = (version: string) => ({ version, packageDigest: 'sha256:-' })

async function evidenceOf(edge: Edge, css: string): Promise<TailwindEvidence> {
    const { ds, version } = await loadEdgeDesignSystem(edge, css)
    return extractEvidence(ds, PACKAGE(version)).evidence
}

/** A project's whole evidence: every class its Level 1's roots and its own registry propose, compiled in its state. */
async function projectEvidence(
    edge: Edge,
    css: string,
    levelOne: TailwindEvidence
): Promise<TailwindEvidence> {
    const { ds, version } = await loadEdgeDesignSystem(edge, css)
    return extractEvidence(ds, PACKAGE(version), {
        rootValues: levelOne.rootValues,
    }).evidence
}

const keyName = (
    knowledge: {
        fact(c: string): { key: { kind: string; key?: string } } | undefined
    },
    candidate: string
) => {
    const key = knowledge.fact(candidate)?.key
    return key === undefined
        ? undefined
        : key.kind === 'key'
          ? key.key
          : 'utilities'
}

/** Level 2 from the whole project catalogue: every class compiled in the project's state and ranked by Tailwind. */
function fromScratch(
    levelOne: TailwindEvidence,
    project: TailwindEvidence
): LevelTwoEvidence {
    const names = new Set(project.catalogue.map((entry) => entry.name))
    return {
        classes: project.catalogue,
        modifierLists: project.modifierLists,
        removed: levelOne.catalogue
            .map((entry) => entry.name)
            .filter((name) => !names.has(name)),
        namespaces: project.namespaces,
        theme: project.theme,
    }
}

/** Every class's facts and narrowing flags, comparable across the two derivations. */
function factsOf(knowledge: ProjectKnowledge): Map<string, string> {
    const facts = new Map<string, string>()
    for (const candidate of knowledge.candidates)
        facts.set(
            candidate,
            JSON.stringify([
                knowledge.fact(candidate),
                knowledge.flags(candidate),
            ])
        )
    return facts
}

function differences(
    left: Map<string, string>,
    right: Map<string, string>
): string[] {
    const out: string[] = []
    for (const name of new Set([...left.keys(), ...right.keys()]))
        if (left.get(name) !== right.get(name)) out.push(name)
    return out.sort()
}

describe('Level 1 keys on real evidence equal the key snapshot', () => {
    test.each(['4.0.0', '4.3.5'] as const)(
        'tailwindcss %s',
        async (edge) => {
            const knowledge = new LevelOneKnowledge(
                await evidenceOf(edge, TAILWIND)
            )
            // The snapshots were recorded on 4.0.0 and 4.3.3; 4.3.5's class list is 4.3.3's, and a class keeps its
            // key on every edge where it exists, so 4.3.5 answers to the 4.3.3 snapshot.
            const recorded = edge === '4.3.5' ? '4.3.3' : edge
            const snapshot = JSON.parse(
                readFileSync(
                    path.join(FIXTURES, `keys/tw-${recorded}.json`),
                    'utf8'
                )
            ) as Record<string, string>
            const mismatches: string[] = []
            for (const candidate of knowledge.candidates) {
                const expected = snapshot[candidate]
                const actual = keyName(knowledge, candidate)
                if (expected !== actual)
                    mismatches.push(`${candidate}: ${expected} -> ${actual}`)
            }
            const missing = Object.keys(snapshot).filter(
                (candidate) => knowledge.fact(candidate) === undefined
            )
            expect(mismatches).toEqual([])
            expect(missing).toEqual([])
        },
        120_000
    )
})

describe('the stable-key rule on real projects', () => {
    test('shadcn (tw-animate-css 1.4.0): Tailwind classes keep Tailwind keys; animate-in is animation', async () => {
        const shadcn = readFileSync(
            path.join(FIXTURES, 'shadcn/globals.css'),
            'utf8'
        ).replace(
            '@import "./shadcn-tailwind.css";',
            readFileSync(
                path.join(FIXTURES, 'shadcn/shadcn-tailwind.css'),
                'utf8'
            )
        )
        const levelOneEvidence = await evidenceOf('4.3.5', TAILWIND)
        const levelOne = new LevelOneKnowledge(levelOneEvidence)
        const { ds, version } = await loadEdgeDesignSystem('4.3.5', shadcn)
        const { evidence, prediction } = new LevelTwoExtractor(
            levelOneEvidence
        ).extract(ds, PACKAGE(version))
        const knowledge = new ProjectKnowledge(levelOne, evidence)
        expect(prediction.everything).toBe(false)
        for (const candidate of ['duration-150', 'duration-300'])
            expect(keyName(knowledge, candidate)).toBe('transitionDuration')
        expect(keyName(knowledge, 'ease-in-out')).toBe(
            'transitionTimingFunction'
        )
        expect(keyName(knowledge, 'ease-out')).toBe('transitionTimingFunction')
        expect(keyName(knowledge, 'animate-in')).toBe('animation')
        // The whole project, incrementally, equals the whole project from scratch.
        const scratch = new ProjectKnowledge(
            levelOne,
            fromScratch(
                levelOneEvidence,
                await projectEvidence('4.3.5', shadcn, levelOneEvidence)
            )
        )
        expect(differences(factsOf(knowledge), factsOf(scratch))).toEqual([])
    }, 180_000)

    test('[--card-gap:12px] goes under gap when the project’s card utility reads it', async () => {
        const css = `${TAILWIND}@utility card { gap: var(--card-gap); padding: 1rem; }\n`
        const levelOneEvidence = await evidenceOf('4.3.5', TAILWIND)
        const levelOne = new LevelOneKnowledge(levelOneEvidence)
        const { ds, version } = await loadEdgeDesignSystem('4.3.5', css)
        const { evidence } = new LevelTwoExtractor(levelOneEvidence).extract(
            ds,
            PACKAGE(version)
        )
        const knowledge = new ProjectKnowledge(levelOne, evidence)
        const [variable] = compileClasses(ds, ['[--card-gap:12px]'])
        expect(variable).toBeDefined()
        expect(knowledge.deriveUsed(variable!).key).toEqual({
            kind: 'key',
            key: 'gap',
        })
        expect(levelOne.deriveUsed(variable!).key.kind).toBe('utilities')
    }, 120_000)
})

/** A base project, and each edit kind of architecture §4.3 applied to it. */
const BASE = `${TAILWIND}@theme {\n  --color-brand: #3b82f6;\n}\n@utility tab-4 {\n  tab-size: 4;\n}\n`
const EDITS: readonly (readonly [string, string])[] = [
    [
        'token key add',
        BASE.replace(
            '--color-brand: #3b82f6;',
            '--color-brand: #3b82f6;\n  --radius-huge: 3rem;'
        ),
    ],
    ['token key remove (project)', BASE.replace('--color-brand: #3b82f6;', '')],
    [
        'token key remove (core)',
        BASE.replace(
            '--color-brand: #3b82f6;',
            '--color-brand: #3b82f6;\n  --color-red-500: initial;'
        ),
    ],
    ['token value change (project)', BASE.replace('#3b82f6', '#000000')],
    [
        'token value change (core, whole namespace)',
        BASE.replace(
            '--color-brand: #3b82f6;',
            '--color-brand: #3b82f6;\n  --spacing: 0.3rem;'
        ),
    ],
    [
        '@theme color add',
        BASE.replace(
            '--color-brand: #3b82f6;',
            '--color-brand: #3b82f6;\n  --color-accent: oklch(0.7 0.2 30);'
        ),
    ],
    [
        '@theme breakpoint add (container)',
        BASE.replace(
            '--color-brand: #3b82f6;',
            '--color-brand: #3b82f6;\n  --breakpoint-3xl: 120rem;'
        ),
    ],
    [
        '@theme default change (transition)',
        BASE.replace(
            '--color-brand: #3b82f6;',
            '--color-brand: #3b82f6;\n  --default-transition-duration: 300ms;'
        ),
    ],
    [
        '@utility add',
        `${BASE}@utility content-auto {\n  content-visibility: auto;\n}\n`,
    ],
    ['@utility edit', BASE.replace('tab-size: 4;', 'tab-size: 8;')],
    [
        '@utility over a core class',
        `${BASE}@utility flex {\n  display: flex;\n  gap: 1rem;\n}\n`,
    ],
    ['plugin add', `${BASE}@plugin "${PLUGIN}";\n`],
    [
        '@theme inline change',
        `${BASE}@theme inline {\n  --color-card: var(--card);\n}\n`,
    ],
    [
        'a value-less root redefined (rounded)',
        BASE.replace(
            '--color-brand: #3b82f6;',
            '--color-brand: #3b82f6;\n  --radius: 9px;'
        ),
    ],
    [
        'a namespace reset (radius)',
        BASE.replace(
            '--color-brand: #3b82f6;',
            '--color-brand: #3b82f6;\n  --radius-*: initial;'
        ),
    ],
    [
        'a theme key that enables a name Tailwind emits nothing for (inset-shadow)',
        BASE.replace(
            '--color-brand: #3b82f6;',
            '--color-brand: #3b82f6;\n  --inset-shadow: 0 1px 3px black;'
        ),
    ],
    [
        'an overlapping @utility',
        `${BASE}@utility rounded-* {\n  margin: --value(--radius-*);\n}\n`,
    ],
    [
        '@theme inline value change',
        `${BASE}@theme inline {\n  --color-card: var(--surface);\n}\n`,
    ],
]

describe('incremental Level 2 equals from-scratch Level 2', () => {
    test.each(['4.0.0', '4.3.5'] as const)(
        'tailwindcss %s, every edit kind and its undo',
        async (edge) => {
            const levelOneEvidence = await evidenceOf(edge, TAILWIND)
            const levelOne = new LevelOneKnowledge(levelOneEvidence)
            const extractor = new LevelTwoExtractor(levelOneEvidence)
            const failures: string[] = []
            const compiled: string[] = []
            for (const [name, css] of [
                ['base', BASE] as const,
                ...EDITS.flatMap((edit) => [
                    edit,
                    [`${edit[0]} (undo)`, BASE] as const,
                ]),
            ]) {
                const { ds, version } = await loadEdgeDesignSystem(edge, css)
                const { evidence, prediction } = extractor.extract(
                    ds,
                    PACKAGE(version)
                )
                const incremental = new ProjectKnowledge(levelOne, evidence)
                const project = await projectEvidence(
                    edge,
                    css,
                    levelOneEvidence
                )
                const scratch = new ProjectKnowledge(
                    levelOne,
                    fromScratch(levelOneEvidence, project)
                )
                const diff = differences(factsOf(incremental), factsOf(scratch))
                if (diff.length > 0)
                    failures.push(
                        `${name}: ${diff.slice(0, 8).join(' ')} (${diff.length})`
                    )
                // A changed class the prediction missed would differ above; a prediction of everything proves nothing.
                if (prediction.everything)
                    failures.push(`${name}: predicted everything`)
                compiled.push(`${name}: ${prediction.compile.length}`)
            }
            // Prediction stays narrow: no edit recompiles half the catalogue.
            for (const line of compiled)
                if (
                    Number(line.slice(line.lastIndexOf(' ') + 1)) >=
                    levelOneEvidence.catalogue.length / 2
                )
                    failures.push(`${line}: too wide`)
            // oxlint-disable-next-line no-console -- the measurement line (predicted classes per state)
            console.log(`[knowledge ${edge}] compiled: ${compiled.join('; ')}`)
            expect(failures).toEqual([])
        },
        600_000
    )
})

describe('under a theme prefix, incremental Level 2 equals from-scratch Level 2', () => {
    const PREFIXED = '@import "tailwindcss" prefix(tw);\n'
    const THEMES = [
        '',
        '@theme inline { --radius-md: 9px; }',
        '@theme { --radius: 9px; --breakpoint-tablet: 61rem; }',
        '@theme { --text-sm--line-height: initial; }',
        '@theme { --radius-*: initial; }',
    ]
    test.each(['4.0.0', '4.3.5'] as const)(
        'tailwindcss %s, every theme edit',
        async (edge) => {
            const levelOneEvidence = await evidenceOf(edge, PREFIXED)
            const levelOne = new LevelOneKnowledge(levelOneEvidence)
            const extractor = new LevelTwoExtractor(levelOneEvidence)
            const failures: string[] = []
            for (const theme of THEMES) {
                const css = `${PREFIXED}${theme}\n`
                const { ds, version } = await loadEdgeDesignSystem(edge, css)
                const { evidence, prediction } = extractor.extract(
                    ds,
                    PACKAGE(version)
                )
                const project = await projectEvidence(
                    edge,
                    css,
                    levelOneEvidence
                )
                const diff = differences(
                    factsOf(new ProjectKnowledge(levelOne, evidence)),
                    factsOf(
                        new ProjectKnowledge(
                            levelOne,
                            fromScratch(levelOneEvidence, project)
                        )
                    )
                )
                if (diff.length > 0)
                    failures.push(`${theme}: ${diff.slice(0, 8).join(' ')}`)
                // Values too, not only facts: the candidate query answers with a class's own declarations.
                const own = new Map(
                    project.catalogue.map((entry) => [
                        entry.name,
                        JSON.stringify(entry.entries),
                    ])
                )
                const predicted = new Map(
                    evidence.classes.map((entry) => [
                        entry.name,
                        JSON.stringify(entry.entries),
                    ])
                )
                for (const entry of levelOneEvidence.catalogue) {
                    const expected = own.get(entry.name)
                    const actual =
                        predicted.get(entry.name) ??
                        (evidence.removed.includes(entry.name)
                            ? undefined
                            : JSON.stringify(entry.entries))
                    if (expected !== actual)
                        failures.push(`${theme}: ${entry.name} declarations`)
                }
                if (prediction.everything)
                    failures.push(`${theme}: predicted everything`)
            }
            expect(failures.slice(0, 10)).toEqual([])
        },
        300_000
    )
})
