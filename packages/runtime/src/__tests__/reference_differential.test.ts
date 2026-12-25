import assert from 'node:assert/strict'
import { test } from 'vitest'
import { mergeAssignments } from '../cells.ts'
import { className, compose, props, residualVariable } from '../merge.ts'
import type { ResidualStyleBundle } from '../residual_types.ts'
import {
    mergeAssignmentsReference,
    className as referenceClassName,
    compose as referenceCompose,
    props as referenceProps,
} from './support/head_reference.ts'

// The reference is written from keys-and-merging §4.1 to §4.3 and shares no
// code with `src/cells.ts`. Cells here are what `@tailwind-x/model` produces (§4.2):
// plain longhands, a longhand in one writing mode (`m@3`), helper variables
// (`--v1`), links (`s~`) and path-qualified cells (`H\u001f…`).

// A deterministic PRNG: every run draws the same cases.
function random(seed: number): () => number {
    let state = seed
    return () => {
        state = (state + 0x6d2b79f5) | 0
        let value = Math.imul(state ^ (state >>> 15), 1 | state)
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296
    }
}

const next = random(0x03b5eed)
const int = (limit: number): number => Math.floor(next() * limit)
const pick = <T>(values: readonly T[]): T => values[int(values.length)]!
const chance = (probability: number): boolean => next() < probability

const PLAIN = ['a', 'b', 'c', 'd'] as const
const PATH = 'H\u001f'
// Flags 0..7: important 1, NARROWER 2, NARROWABLE 4. Certified pairs (6) are
// weighted so that narrowing is common.
const FLAGS = [0, 1, 2, 3, 4, 5, 6, 6, 6, 6, 7] as const
const KEYS = ['k0', 'k1', 'k2', 'k3', 'k4', 'k5'] as const
const ORIGINS = [undefined, undefined, undefined, undefined, 'pkg:a', 'pkg:b']

function subset<T>(values: readonly T[], min: number, max: number): T[] {
    const pool = [...values]
    const count = min + int(max - min + 1)
    const chosen: T[] = []
    for (let index = 0; index < count && pool.length > 0; index += 1)
        chosen.push(pool.splice(int(pool.length), 1)[0]!)
    return chosen
}

/** The cells of one random class, including mixed links and writes by mode. */
function randomCells(): string[] {
    const cells: string[] = []
    const form = int(8)
    if (form < 3) cells.push(...subset(PLAIN, 1, 4))
    else if (form === 3) {
        // A logical declaration: one cell per writing mode it differs in.
        cells.push(...subset([0, 1, 2, 3, 4, 5], 1, 6).map((m) => `m@${m}`))
        if (chance(0.5)) cells.push(...subset(PLAIN, 1, 2))
    } else if (form === 4) {
        // The same property in every mode, plus a physical neighbour.
        cells.push('m')
        if (chance(0.5)) cells.push(...subset(PLAIN, 1, 2))
    } else if (form === 5) {
        // A layer: a helper variable and a link.
        cells.push(pick(['--v1', '--v2']), 's~')
        if (chance(0.3)) cells.push('--v3')
    } else if (form === 6) {
        // A class that writes the composed property itself, or only a variable.
        cells.push(...(chance(0.5) ? ['s'] : [pick(['--v1', '--v2'])]))
        if (chance(0.5)) cells.push(...subset(PLAIN, 1, 2))
    } else if (form === 7) {
        cells.push(...subset([0, 1, 2, 3, 4, 5], 1, 6).map((m) => `m@${m}~`))
        if (chance(0.5)) cells.push(`m@${int(6)}`)
        if (chance(0.5)) cells.push(...subset(PLAIN, 1, 2), '--v1')
    }
    return chance(0.25) ? cells.map((cell) => `${PATH}${cell}`) : cells
}

let candidateCount = 0
function randomBundle(): ResidualStyleBundle {
    // Keys: mostly typed, sometimes a marker or verbatim utility (no key).
    const key = chance(0.12) ? null : pick(KEYS)
    const classes = Array.from({ length: 1 + int(3) }, () => {
        candidateCount += 1
        return [
            `c${candidateCount}`,
            key === null ? [] : randomCells(),
            key === null ? 0 : pick(FLAGS),
        ] as const
    })
    const origin = pick(ORIGINS)
    return origin === undefined ? [key, classes] : [key, classes, origin]
}

const randomAssignments = (): ResidualStyleBundle[] =>
    Array.from({ length: 1 + int(8) }, randomBundle)

test('mergeAssignments equals the plain reference on 20 000 random sequences', () => {
    let narrowings = 0
    let removals = 0
    let kept = 0
    for (let index = 0; index < 20_000; index += 1) {
        const assignments = randomAssignments()
        const expected = mergeAssignmentsReference(assignments, () => {
            narrowings += 1
        })
        const actual = mergeAssignments(assignments)
        assert.deepEqual(actual, expected, `#${index}`)
        const classes = (list: readonly ResidualStyleBundle[]) =>
            list.reduce((total, bundle) => total + bundle[1].length, 0)
        removals += classes(assignments) - classes(actual)
        kept += classes(actual)
    }
    // The run exercises narrowing, removal and survival, not one of them.
    assert.ok(narrowings > 2_000, `too few narrowings: ${narrowings}`)
    assert.ok(removals > 10_000, `too few removals: ${removals}`)
    assert.ok(kept > 20_000, `too few survivors: ${kept}`)
}, 60_000)

test('a handle keeps its surviving assignments in write order, so merging it again changes nothing', () => {
    // keys-and-merging §4.6.
    for (let index = 0; index < 20_000; index += 1) {
        const once = mergeAssignmentsReference(randomAssignments())
        assert.deepEqual(mergeAssignments(once), once, `#${index}`)
    }
}, 60_000)

// Overlapping keys, markers and verbatim bundles, so replacement, narrowing,
// append order and deduplication all occur in the randomized calls.
const STYLES = Array.from({ length: 40 }, () => ({
    __txStyle: 1 as const,
    bundles: Array.from({ length: 1 + int(3) }, randomBundle),
}))
const VARIABLES = Array.from({ length: 4 }, (_, index) =>
    residualVariable(`--v${index % 3}` as `--${string}`, index)
)
// What the types never admit but a call may still carry: it adds nothing.
const UNTAGGED = [{}, 'flex', 0, { nope: true }] as const

function operand(variables: boolean, depth = 0): unknown {
    const roll = next()
    if (roll < 0.6) return pick(STYLES)
    if (roll < 0.75 && variables) return pick(VARIABLES)
    if (roll < 0.85 && depth < 2)
        return [operand(variables, depth + 1), operand(variables, depth + 1)]
    if (roll < 0.95) return pick([false, null, undefined] as const)
    return pick(UNTAGGED)
}

test('the cached runtime equals the plain reference on 30 000 random calls', () => {
    const methods = ['props', 'className', 'compose'] as const
    let withVariables = 0
    for (let index = 0; index < 30_000; index += 1) {
        const method = methods[index % methods.length]!
        // Variable bindings reach only props, as the types require.
        const count = Math.floor(next() * 5)
        const values = Array.from({ length: count }, () =>
            operand(method === 'props')
        ) as never[]
        if (method === 'props') {
            const actual = props(...values)
            if (actual.style) withVariables += 1
            assert.deepEqual(actual, referenceProps(...values), `#${index}`)
        } else if (method === 'className') {
            assert.equal(
                className(...values),
                referenceClassName(...values),
                `#${index}`
            )
        } else {
            assert.deepEqual(
                compose(...values),
                referenceCompose(...values),
                `#${index}`
            )
        }
    }
    assert.ok(withVariables > 2_000, `too few variable cases: ${withVariables}`)
}, 60_000)
