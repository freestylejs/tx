import assert from 'node:assert/strict'
import {
    LevelOneKnowledge,
    type LevelTwoEvidence,
    ProjectKnowledge,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'
import {
    CertificationIndex,
    certificationKey,
    propertyCells,
    rankUnsafeFlag,
} from '../knowledge/certification.ts'
import { keyInputs, mergeFacts } from '../knowledge/class_facts.ts'
import { graphOf } from '../knowledge/level_one.ts'
import { LevelOneFirstFacts } from '../knowledge/level_two.ts'
import { LayeredVariableFacts } from '../knowledge/variable_graph.ts'
import { CORE, cls, state } from './support/evidence.ts'

const levelOne = new LevelOneKnowledge(state(CORE))

function project(
    classes: LevelTwoEvidence['classes'],
    removed: readonly string[] = []
): ProjectKnowledge {
    // Every class of the project in the project's order (a from-scratch Level 2).
    const all = [
        ...levelOne.candidates.filter((c) => !removed.includes(c)),
        ...classes.map((c) => c.name),
    ]
    const own = new Map(classes.map((c) => [c.name, c]))
    return new ProjectKnowledge(levelOne, {
        classes: [...new Set(all)].map((name, index) => ({
            ...(own.get(name) ?? levelOne.classEvidence(name)!),
            order: String(index),
        })),
        modifierLists: [],
        removed,
        namespaces: [],
        theme: [],
    })
}

const keyOf = (knowledge: ProjectKnowledge, candidate: string) => {
    const fact = knowledge.fact(candidate)
    assert.ok(fact, candidate)
    return fact.key.kind === 'key' ? fact.key.key : 'utilities'
}

// tw-animate-css: `animate-in` reads Tailwind's own duration and easing variables.
const ANIMATE_IN = cls(
    'animate-in',
    [
        [
            'animation',
            'enter var(--tw-duration, .15s) var(--tw-ease, ease) var(--tw-animation-delay, 0s) var(--tw-animation-iteration-count, 1) var(--tw-animation-direction, normal) var(--tw-animation-fill-mode, none)',
        ],
        ['--tw-enter-opacity', 'initial'],
    ],
    { parse: { kind: 'static', root: 'animate-in', hasValue: false } }
)

describe('the stable-key rule: a Tailwind class keeps the key Tailwind’s own stylesheet gives it', () => {
    test('a plugin that reads --tw-duration and --tw-ease does not re-key duration-* and ease-*', () => {
        const shadcn = project([ANIMATE_IN])
        assert.equal(keyOf(shadcn, 'duration-300'), 'transitionDuration')
        assert.equal(keyOf(shadcn, 'ease-in-out'), 'transitionTimingFunction')
        assert.equal(keyOf(shadcn, 'animate-in'), 'animation')
        // Without the stable-key rule the whole project's readers would move them: the defect it fixes.
        const naive = new LevelOneKnowledge(state([...CORE, ANIMATE_IN]))
        assert.deepEqual(naive.fact('duration-300')?.key, {
            kind: 'key',
            key: 'animation',
        })
    })

    test('a variable Tailwind does not know is placed by the project’s utilities', () => {
        const card = cls(
            'card',
            [
                ['gap', 'var(--card-gap)'],
                ['padding', '1rem'],
            ],
            {
                parse: { kind: 'static', root: 'card', hasValue: false },
            }
        )
        const variable = cls('[--card-gap:12px]', [['--card-gap', '12px']], {
            parse: { kind: 'arbitrary', root: '--card-gap', hasValue: true },
        })
        const knowledge = project([card])
        assert.deepEqual(knowledge.deriveUsed(variable).key, {
            kind: 'key',
            key: 'gap',
        })
        assert.equal(keyOf(knowledge, 'card'), 'gap')
        // Level 1 alone has no reader: utilities.
        assert.equal(levelOne.deriveUsed(variable).key.kind, 'utilities')
    })

    test('merging is decided by the whole project: a changed Level 1 class keeps its key, its cells follow its project CSS', () => {
        const override = cls('truncate', [
            ['overflow', 'hidden'],
            ['text-overflow', 'ellipsis'],
            ['white-space', 'nowrap'],
            ['display', 'block'],
        ])
        const knowledge = project([override])
        assert.ok(knowledge.changed.has('truncate'))
        assert.equal(keyOf(knowledge, 'truncate'), 'overflow')
        assert.ok(
            knowledge.fact('truncate')?.cells[0]?.cells.includes('display')
        )
        assert.ok(
            !levelOne.fact('truncate')?.cells[0]?.cells.includes('display')
        )
    })

    test('a removed class is gone; an unchanged class is Level 1’s own fact', () => {
        const knowledge = project([], ['ring-black'])
        assert.equal(knowledge.fact('ring-black'), undefined)
        assert.equal(knowledge.fact('p-4'), levelOne.fact('p-4'))
        assert.ok(!knowledge.candidates.includes('ring-black'))
    })
})

describe('the bounded closure: only Level 1 classes whose merge facts the project changes are derived again', () => {
    // `tint-1` writes a variable no Level 1 class reads; `shadow-sm` reads a variable no Level 1 class writes.
    const TINT = cls('tint-1', [
        ['--tw-tint', '1'],
        ['opacity', 'var(--tw-tint)'],
    ])
    const LONE = cls('lone-1', [
        ['--tw-lone', '1'],
        ['opacity', '1'],
    ])
    const base = new LevelOneKnowledge(state([...CORE, TINT, LONE]))
    const added = [
        // Reads `--tw-lone` for the first time: the write of `lone-1` now counts.
        cls('lonely', [['filter', 'opacity(var(--tw-lone))']]),
        // Writes `--tw-shadow-color` for the first time: it becomes a helper.
        cls('shadow-brand', [['--tw-shadow-color', 'var(--color-brand)']]),
        // Reads `--tw-leading` and `--tw-tint` again: Level 1 already reads both.
        cls('text-brand', [
            ['font-size', 'var(--text-lg)'],
            ['line-height', 'var(--tw-leading, 1.5)'],
            ['opacity', 'var(--tw-tint)'],
        ]),
    ]
    const knowledge = new ProjectKnowledge(base, {
        classes: [...base.candidates, ...added.map((c) => c.name)].map(
            (name, index) => ({
                ...(added.find((c) => c.name === name) ??
                    base.classEvidence(name)!),
                order: String(index),
            })
        ),
        modifierLists: [],
        removed: [],
        namespaces: [],
        theme: [],
    })

    // Every Level 1 class's merge facts derived again under the whole project's graph (the unbounded rule).
    const layered = new LayeredVariableFacts(base.graph, graphOf(added))
    const scope = {
        keyFacts: new LevelOneFirstFacts(base.graph, layered),
        mergeFacts: layered,
    }
    const unbounded = (candidate: string) => {
        const own = base.fact(candidate)
        if (!own) return undefined
        const kept = keyInputs(base.classEvidence(candidate)!, scope.keyFacts)
        return { ...own, ...mergeFacts(kept, scope) }
    }

    test('every Level 1 class has the fact the unbounded derivation gives it', () => {
        for (const candidate of base.candidates)
            assert.deepEqual(
                knowledge.fact(candidate),
                unbounded(candidate),
                candidate
            )
    })

    test('a newly read or newly helper variable re-derives its classes; one read again does not', () => {
        assert.notDeepEqual(knowledge.fact('lone-1'), base.fact('lone-1'))
        assert.ok(
            knowledge
                .fact('lone-1')
                ?.declarations.some((d) => d.property === '--tw-lone')
        )
        assert.ok(
            !base
                .fact('lone-1')
                ?.declarations.some((d) => d.property === '--tw-lone')
        )
        // Not derived again: Level 1's own fact object.
        for (const candidate of ['leading-7', 'text-lg', 'tint-1', 'p-4'])
            assert.equal(
                knowledge.fact(candidate),
                base.fact(candidate),
                candidate
            )
    })

    test('certification flags agree with an index of every class’s unbounded fact', () => {
        const entries = knowledge.candidates.flatMap((candidate) => {
            const fact = base.fact(candidate)
                ? unbounded(candidate)
                : knowledge.fact(candidate)
            const rank = knowledge.rank(candidate)
            return fact && rank !== null
                ? [
                      {
                          candidate,
                          key: certificationKey(fact),
                          cells:
                              rankUnsafeFlag(fact) === 0
                                  ? propertyCells(fact)
                                  : null,
                          rank,
                      },
                  ]
                : []
        })
        const index = new CertificationIndex(entries)
        for (const entry of entries)
            assert.equal(
                knowledge.flags(entry.candidate),
                index.flagsOf(entry),
                entry.candidate
            )
    })
})
