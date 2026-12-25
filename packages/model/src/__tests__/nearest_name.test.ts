/**
 * `nearestName` (the suggestion of TX1202, TX1004, TX1253 and config keys): the closest candidate by edit distance,
 * within a bound; a tie goes to the longer shared prefix, then the closer length, then the earlier candidate.
 */
import assert from 'node:assert/strict'
import { editDistance, nearestName } from '@tailwind-x/model'
import { test } from 'vitest'

test('ties prefer the shared prefix, then the length: bg-red-550 suggests bg-red-500', () => {
    const reds = ['bg-red-50', 'bg-red-100', 'bg-red-500', 'bg-red-950']
    assert.equal(nearestName('bg-red-550', reds), 'bg-red-500')
    assert.equal(nearestName('bg-red-550', reds.toReversed()), 'bg-red-500')
})

test('among equal distances, a candidate that only deletes stray characters comes first, then the shorter', () => {
    const paddings = ['p-40', 'p-44', 'p-4', 'p-px']
    assert.equal(nearestName('p-4.', paddings), 'p-4')
    assert.equal(nearestName('p-4.', paddings.toReversed()), 'p-4')
    assert.equal(
        nearestName('rounded--lg', ['rounded-t-lg', 'rounded-lg']),
        'rounded-lg'
    )
    // A number without one of its digits is another number: it keeps no preference.
    assert.equal(nearestName('z-505', ['z-50', 'z-500']), 'z-500')
    assert.equal(nearestName('ab', ['abcd', 'a']), 'a')
    assert.equal(nearestName('axb', ['axbc', 'axc', 'ax']), 'ax')
})

test('the closest wins over a shared prefix; nothing within the bound gives undefined', () => {
    assert.equal(nearestName('pading', ['padding', 'pad']), 'padding')
    assert.equal(nearestName('p-banana', ['p-4', 'px-4']), undefined)
    assert.equal(nearestName('colr', ['color', 'colour']), 'color')
})

/** The rule without the bound: every distance computed in full. */
function fullDistance(left: string, right: string): number {
    const rows = Array.from({ length: left.length + 1 }, (_row, row) =>
        Array.from({ length: right.length + 1 }, (_cell, column) =>
            row === 0 ? column : column === 0 ? row : 0
        )
    )
    for (let row = 1; row <= left.length; row += 1)
        for (let column = 1; column <= right.length; column += 1)
            rows[row]![column] = Math.min(
                rows[row - 1]![column]! + 1,
                rows[row]![column - 1]! + 1,
                rows[row - 1]![column - 1]! +
                    (left[row - 1] === right[column - 1] ? 0 : 1)
            )
    return rows[left.length]![right.length]!
}

const digitsOf = (name: string) => [...name].filter((c) => /\d/u.test(c)).join()

function reference(name: string, candidates: readonly string[]) {
    const ranked = candidates
        .map((candidate, index) => {
            const distance = fullDistance(name, candidate)
            let shared = 0
            while (shared < name.length && name[shared] === candidate[shared])
                shared += 1
            const deletes =
                candidate.length + distance === name.length &&
                digitsOf(candidate) === digitsOf(name)
            return {
                candidate,
                rank: [
                    distance,
                    deletes ? 0 : 1,
                    -shared,
                    Math.abs(candidate.length - name.length),
                    candidate.length,
                    index,
                ],
            }
        })
        .filter(({ rank }) => rank[0]! <= Math.max(2, name.length / 3))
        .toSorted((left, right) => {
            const at = left.rank.findIndex((n, k) => n !== right.rank[k])
            return at < 0 ? 0 : left.rank[at]! - right.rank[at]!
        })
    return ranked[0]?.candidate
}

test('the bounded distance is exact within its bound and above it beyond', () => {
    assert.equal(editDistance('bg-red-500', 'bg-red-550'), 1)
    assert.equal(editDistance('bg-red-500', 'bg-red-550', 1), 1)
    assert.ok(editDistance('p-4', 'translate-x-full', 3) > 3)
    assert.ok(editDistance('kitten', 'sitting', 2) > 2)
    assert.equal(editDistance('kitten', 'sitting', 3), 3)
})

test('the bound never changes a suggestion: generated families against the full rule', () => {
    let seed = 7
    const next = (n: number) => {
        seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
        return seed % n
    }
    const roots = ['bg', 'text', 'border', 'inset-x', 'p', 'translate-y']
    const values = ['red-500', 'red-50', '4', '0.5', 'px', 'full', '[13px]']
    const word = () =>
        `${roots[next(roots.length)]}-${values[next(values.length)]}${next(4) === 0 ? String(next(1000)) : ''}`
    for (let round = 0; round < 400; round += 1) {
        const family = Array.from({ length: 1 + next(40) }, word)
        const name = next(3) === 0 ? word() : `${word()}${'x'.repeat(next(4))}`
        assert.equal(
            nearestName(name, family),
            reference(name, family),
            `${name} among ${family.join(' ')}`
        )
    }
})
