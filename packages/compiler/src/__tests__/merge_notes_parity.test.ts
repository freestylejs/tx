import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import {
    CLASS_IMPORTANT,
    CLASS_NARROWABLE,
    CLASS_NARROWER,
    CLASS_UNCERTIFIED,
} from '@tailwind-x/model'
import {
    className,
    type MergeAssignment,
    type MergeClass,
    mergeAssignments,
} from '@tailwind-x/runtime/merge'
import { candidatesOfMerged, mergeNoting } from '../merge_notes.ts'

function referenceNoting(assignments: readonly MergeAssignment[]) {
    const unbeaten: { earlier: MergeClass; later: MergeClass }[] = []
    const seen = new Set<string>()
    const merged = mergeAssignments(assignments, (earlier, later) => {
        if (
            !((earlier[2] | later[2]) & CLASS_UNCERTIFIED) &&
            (earlier[2] ^ later[2]) & CLASS_IMPORTANT
        )
            return
        const id = `${earlier[0]}\u0000${later[0]}`
        if (seen.has(id)) return
        seen.add(id)
        unbeaten.push({ earlier, later })
    })
    return { merged, unbeaten }
}

function lcg(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        return state
    }
}

const KEYS: readonly (string | null)[] = [
    null,
    'padding',
    'paddingInline',
    'paddingBlock',
    'color',
    'backgroundColor',
    'boxShadow',
    'hover\x1fpadding',
    'hover\x1fcolor',
]

const CELL_POOLS: readonly (readonly string[])[] = [
    ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
    ['paddingLeft@0', 'paddingRight@0'],
    ['paddingTop@0', 'paddingBottom@0'],
    ['paddingLeft@1', 'paddingRight@1'],
    ['paddingTop'],
    ['paddingLeft'],
    ['color'],
    ['backgroundColor'],
    ['boxShadow', '--tw-shadow'],
    ['boxShadow~', '--tw-shadow'],
    ['hover\x1fpaddingTop', 'hover\x1fpaddingBottom'],
    ['hover\x1fpaddingTop'],
    ['hover\x1fcolor'],
    [],
]

const FLAGS = [
    0,
    CLASS_IMPORTANT,
    CLASS_NARROWER,
    CLASS_NARROWABLE,
    CLASS_NARROWER | CLASS_NARROWABLE,
    CLASS_IMPORTANT | CLASS_NARROWER,
    CLASS_UNCERTIFIED,
    CLASS_UNCERTIFIED | CLASS_NARROWER | CLASS_NARROWABLE,
]

const ORIGINS: readonly (string | undefined)[] = [undefined, 'pkg-a', 'pkg-b']

describe('mergeNoting indexed merge matches runtime mergeAssignments', () => {
    test('differential parity across 500 seeded assignment sequences including narrowing, writing modes, links, helpers, origins and markers', () => {
        const next = lcg(20261206)
        for (let trial = 0; trial < 500; trial += 1) {
            const length = next() % 20
            const assignments: MergeAssignment[] = []
            for (let i = 0; i < length; i += 1) {
                const key = KEYS[next() % KEYS.length]!
                const count = 1 + (next() % 3)
                const classes: MergeClass[] = []
                for (let j = 0; j < count; j += 1) {
                    const cells = CELL_POOLS[next() % CELL_POOLS.length]!
                    const flags = FLAGS[next() % FLAGS.length]!
                    classes.push([`c-${trial}-${i}-${j}`, cells, flags])
                }
                const origin = ORIGINS[next() % ORIGINS.length]
                assignments.push(
                    origin === undefined
                        ? [key, classes]
                        : [key, classes, origin]
                )
            }
            const actual = mergeNoting(assignments)
            const expected = referenceNoting(assignments)
            assert.deepEqual(
                actual.merged,
                expected.merged,
                `trial ${trial} merged mismatch`
            )
            assert.deepEqual(
                actual.unbeaten,
                expected.unbeaten,
                `trial ${trial} unbeaten mismatch`
            )
            assert.equal(
                candidatesOfMerged(actual.merged),
                className({ __txStyle: 1, bundles: assignments }),
                `trial ${trial} candidates mismatch`
            )
        }
    })
})
