import assert from 'node:assert/strict'
import {
    type ClassFact,
    ClassSketchSchema,
    field,
    LevelOneKnowledge,
    type LevelTwoEvidence,
    ProjectKnowledge,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { CORE, cls, state } from './support/evidence.ts'

/** Level 1 that counts the facts it derives or answers. */
class CountingLevelOne extends LevelOneKnowledge {
    readonly asked = new Set<string>()

    override fact(candidate: string): ClassFact | undefined {
        this.asked.add(candidate)
        return super.fact(candidate)
    }
}

const EVIDENCE = state(CORE)
const derived = new LevelOneKnowledge(EVIDENCE)
// The sketches cross the store as JSON, through their schema.
const stored = field
    .array(ClassSketchSchema)
    .parse(JSON.parse(JSON.stringify(derived.sketches())), '$')

function project(levelOne: LevelOneKnowledge): ProjectKnowledge {
    // tw-animate-css: `animate-in` reads Tailwind's own duration and easing variables.
    const animateIn = cls(
        'animate-in',
        [['animation', 'enter var(--tw-duration, .15s) var(--tw-ease, ease)']],
        { parse: { kind: 'static', root: 'animate-in', hasValue: false } }
    )
    const truncate = cls('truncate', [
        ['overflow', 'hidden'],
        ['text-overflow', 'ellipsis'],
        ['white-space', 'nowrap'],
        ['display', 'block'],
    ])
    const own = new Map([animateIn, truncate].map((c) => [c.name, c]))
    const names = [...new Set([...levelOne.candidates, ...own.keys()])]
    const evidence: LevelTwoEvidence = {
        classes: names.map((name, index) => ({
            ...(own.get(name) ?? levelOne.classEvidence(name)!),
            order: String(index),
        })),
        modifierLists: [],
        removed: [],
        namespaces: [],
        theme: [],
    }
    return new ProjectKnowledge(levelOne, evidence)
}

describe('class sketches: Level 1 certification without facts (architecture §4.3, §7)', () => {
    test('equal frozen physical footprints share sketches and certification cells, not ranks', () => {
        const level = new LevelOneKnowledge(
            state([
                cls('width-first', [['width', '1px']]),
                cls('width-last', [['width', '2px']]),
            ])
        )
        const first = level.sketch('width-first')
        const last = level.sketch('width-last')
        assert.ok(first && last)
        assert.deepEqual(first.cells, [['width', 63]])
        assert.equal(first.cells, last.cells)
        assert.ok(Object.isFrozen(first.cells))
        const firstEntry = level.certificationEntry('width-first')
        const lastEntry = level.certificationEntry('width-last')
        assert.ok(firstEntry && lastEntry)
        assert.equal(firstEntry.cells, lastEntry.cells)
        assert.notEqual(firstEntry.rank, lastEntry.rank)
    })
    test('a stored Level 1 certifies exactly as a derived one, and derives no fact for it', () => {
        const sketched = new CountingLevelOne(EVIDENCE, stored)
        assert.deepEqual(
            sketched.certification.uncertified(),
            derived.certification.uncertified()
        )
        for (const candidate of derived.candidates)
            assert.equal(
                sketched.flags(candidate),
                derived.flags(candidate),
                candidate
            )
        assert.deepEqual(sketched.sketches(), derived.sketches())
        assert.equal(sketched.asked.size, 0)
    })

    test('a project over a stored Level 1 certifies exactly as over a derived one', () => {
        const sketchedLevelOne = new CountingLevelOne(EVIDENCE, stored)
        const overStored = project(sketchedLevelOne)
        const overDerived = project(new LevelOneKnowledge(EVIDENCE))
        assert.deepEqual(
            overStored.certification.uncertified(),
            overDerived.certification.uncertified()
        )
        for (const candidate of overDerived.candidates)
            assert.equal(
                overStored.flags(candidate),
                overDerived.flags(candidate),
                candidate
            )
        // Only the changed class has its Level 1 fact asked: `animate-in` reads
        // `--tw-duration`/`--tw-ease`, which Level 1 already reads and writes, so
        // the project changes no merge fact of `duration-*`/`ease-*`.
        assert.deepEqual([...sketchedLevelOne.asked], ['truncate'])
    })

    test('a class without a fact has no sketch', () => {
        const sketched = new LevelOneKnowledge(EVIDENCE, stored)
        for (const candidate of derived.candidates)
            assert.equal(
                sketched.sketch(candidate) === undefined,
                derived.fact(candidate) === undefined,
                candidate
            )
    })
})
