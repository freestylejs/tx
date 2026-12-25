import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import * as actualCells from '../cells.ts'
import * as actualCache from '../identity_cache.ts'
import * as mergeOn from '../merge.ts'
import { createRecipe } from '../recipe.ts'
import type {
    ResidualStyleBundle,
    ResidualStyleHandle,
} from '../residual_types.ts'
import {
    COMBINATION_TOTAL,
    combinationOperandValue,
    generateCombinationCalls,
} from './support/combinations.ts'

// Cache on: the module under test, imported once.
// Cache off: a second instance of the same source with the identity cache
// module replaced by a miss-only double. The differential over the shared
// 480-combination generator is only meaningful when the two instances really
// differ, which the explicit identity assertions below pin down.

// One class under a key whose only cell is the key itself: two bundles of one
// key replace each other, bundles of different keys never overlap.
function bundle(
    cell: string,
    candidate: string,
    origin?: string
): ResidualStyleBundle {
    return origin === undefined
        ? [cell, [[candidate, [cell], 0]]]
        : [cell, [[candidate, [cell], 0]], origin]
}

function handle(
    ...bundles: readonly ResidualStyleBundle[]
): ResidualStyleHandle {
    return { __txStyle: 1, bundles }
}

const displayFlex = handle(bundle('display', 'flex'))
const displayGrid = handle(bundle('display', 'grid'))
const padding2 = handle(bundle('padding', 'p-2'))
const padding4 = handle(bundle('padding', 'p-4'))
const background = handle(bundle('backgroundColor', 'bg-red-500'))
const color = handle(bundle('color', 'text-blue-500'))
const handles = [
    displayFlex,
    displayGrid,
    padding2,
    padding4,
    background,
    color,
]

test('the identity cache is a pure differential over the 480-combination generator', async () => {
    // Cache on: a second instance of the real merge with the real cache
    // functions wrapped in spies, so the differential can prove that this
    // instance actually stores and then hits.
    const lookupSpy = vi.fn<typeof actualCache.lookupIdentity>(
        actualCache.lookupIdentity
    )
    const storeSpy = vi.fn<typeof actualCache.storeIdentity>(
        actualCache.storeIdentity
    )
    vi.resetModules()
    vi.doMock('../identity_cache.ts', () => ({
        lookupIdentity: lookupSpy,
        storeIdentity: storeSpy,
    }))
    let mergeSpy: typeof import('../merge.ts')
    try {
        mergeSpy = await import('../merge.ts')
    } finally {
        vi.doUnmock('../identity_cache.ts')
    }

    // Cache off: a second instance of the same source with a miss-only
    // double. Every lookup misses and every store is discarded; merge work is
    // counted so the differential can prove each call recomputed the value.
    const offLookup = vi.fn<() => undefined>(() => undefined)
    const offStore = vi.fn<() => undefined>(() => undefined)
    const offMerge = vi.fn<typeof actualCells.mergeAssignments>(
        actualCells.mergeAssignments
    )
    vi.resetModules()
    vi.doMock('../identity_cache.ts', () => ({
        lookupIdentity: offLookup,
        storeIdentity: offStore,
    }))
    vi.doMock('../cells.ts', () => ({
        ...actualCells,
        mergeAssignments: offMerge,
    }))
    let mergeOff: typeof import('../merge.ts')
    try {
        mergeOff = await import('../merge.ts')
    } finally {
        vi.doUnmock('../identity_cache.ts')
        vi.doUnmock('../cells.ts')
    }
    assert.notEqual(mergeOff.props, mergeSpy.props)

    // Cache-on accounting on handles owned by this test. The first call only
    // records the promotion marker, the second stores, and a later call is
    // one lookup with no store.
    const onA = handle(bundle('display', 'flex'))
    const onB = handle(bundle('padding', 'p-2'))
    mergeSpy.props(onA, onB)
    assert.equal(storeSpy.mock.calls.length, 1)
    mergeSpy.props(onA, onB)
    assert.equal(storeSpy.mock.calls.length, 2)
    lookupSpy.mockClear()
    storeSpy.mockClear()
    const hit = mergeSpy.className(onA, onB)
    assert.equal(lookupSpy.mock.calls.length, 1)
    assert.equal(storeSpy.mock.calls.length, 0)
    assert.equal(lookupSpy.mock.results[0]!.value, hit)
    mergeSpy.compose(onA, onB)
    const composedHit = mergeSpy.compose(onA, onB)
    assert.equal(mergeSpy.compose(onA, onB), composedHit)

    // Cache-off accounting: the double is installed and every lookup misses.
    // Its stores retain nothing, so the effective counts per call are zero.
    const lookupsBefore = offLookup.mock.calls.length
    const storesBefore = offStore.mock.calls.length
    const mergesBefore = offMerge.mock.calls.length
    const offFirst = mergeOff.compose(onA, onB)
    const offSecond = mergeOff.compose(onA, onB)
    assert.notEqual(offFirst, offSecond)
    assert.equal(offLookup.mock.calls.length - lookupsBefore, 2)
    assert.equal(offStore.mock.calls.length - storesBefore, 2)
    // Each uncached call performed the merge again: nothing was retained.
    assert.equal(offMerge.mock.calls.length - mergesBefore, 2)
    assert.ok(
        offLookup.mock.results.every((result) => result.value === undefined)
    )
    assert.ok(
        offStore.mock.results.every((result) => result.value === undefined)
    )

    const calls = generateCombinationCalls()
    assert.equal(calls.length * 8, COMBINATION_TOTAL)
    assert.equal(COMBINATION_TOTAL, 480)
    let checked = 0
    for (const call of calls) {
        for (let bits = 0; bits < 8; bits += 1) {
            const values = call.operands.map((operand) =>
                combinationOperandValue(operand, bits, handles)
            )
            const withCache =
                call.method === 'className'
                    ? mergeSpy.className(...values)
                    : mergeSpy.props(...values)
            const withoutCache =
                call.method === 'className'
                    ? mergeOff.className(...values)
                    : mergeOff.props(...values)
            assert.deepEqual(
                withCache,
                withoutCache,
                `${call.method} #${checked}`
            )
            checked += 1
        }
    }
    assert.equal(checked, COMBINATION_TOTAL)
    // The off instance never observed a hit: every cache lookup missed, so
    // the 480 values above are genuinely uncached evaluations.
    assert.ok(
        offLookup.mock.results.every((result) => result.value === undefined)
    )
    assert.ok(
        offStore.mock.results.every((result) => result.value === undefined)
    )
})

test('the same flattened handle sequence hits by identity, mode and order', () => {
    assert.deepEqual(mergeOn.props(displayFlex), mergeOn.props(displayFlex))
    assert.equal(
        mergeOn.className(displayFlex, padding2),
        mergeOn.className(displayFlex, padding2)
    )
    // The first sighting of a sequence is not cached (see storeIdentity);
    // the second stores it, so a third call returns the stored value.
    mergeOn.compose(displayFlex, padding2)
    assert.equal(
        mergeOn.compose(displayFlex, padding2),
        mergeOn.compose(displayFlex, padding2)
    )
    // The key is the flattened sequence: the same handles reached through an
    // array, or through no-op values, hit the same entry.
    assert.deepEqual(mergeOn.props(displayFlex), mergeOn.props([displayFlex]))
    assert.deepEqual(
        mergeOn.props(displayFlex),
        mergeOn.props(false, null, undefined, displayFlex)
    )
    // Order and mode stay in the key.
    assert.notDeepEqual(
        mergeOn.props(displayFlex, padding2),
        mergeOn.props(padding2, displayFlex)
    )
    assert.notDeepEqual(
        mergeOn.props(displayFlex, padding2),
        mergeOn.props(displayFlex)
    )
    assert.notEqual(
        mergeOn.className(padding4, padding2),
        mergeOn.className(padding2, padding4)
    )
    // Multiplicity is part of the identity; a repeated handle stays once.
    assert.equal(
        mergeOn.className(displayFlex, displayFlex),
        mergeOn.className(displayFlex, displayFlex)
    )
    assert.equal(mergeOn.className(displayFlex, displayFlex), 'flex')
})

test('the one-handle fast path resolves and caches a single handle per mode', () => {
    const resolved = mergeOn.props(displayFlex)
    assert.deepEqual(mergeOn.props(displayFlex), resolved)
    assert.notEqual(mergeOn.props(displayFlex), resolved)
    assert.deepEqual(resolved, { className: 'flex' })
    assert.equal(mergeOn.className(padding2), 'p-2')
    assert.equal(mergeOn.className(padding2), mergeOn.className(padding2))
    // A single handle merges its own bundles, as the loop did.
    const overlapping = mergeOn.compose(
        handle(bundle('padding', 'p-9')),
        padding2
    )
    assert.equal(mergeOn.props(overlapping).className, 'p-2')
    mergeOn.compose(displayGrid)
    assert.equal(mergeOn.compose(displayGrid), mergeOn.compose(displayGrid))
})

test('a call with a variable binding is never cached', () => {
    const first = mergeOn.props(displayFlex, mergeOn.residualVariable('--x', 1))
    const second = mergeOn.props(
        displayFlex,
        mergeOn.residualVariable('--x', 1)
    )
    assert.deepEqual(first, second)
    // A fresh resolution each call, not the cached one.
    assert.notEqual(first, second)
    assert.deepEqual(
        mergeOn.props(displayFlex, mergeOn.residualVariable('--x', 2)).style,
        { '--x': 2 }
    )
    // The variable call itself leaves both roots untouched; the later
    // variable-free call is served by the className cache, and a variable-only
    // call returns without a merge or a store.
    assert.deepEqual(mergeOn.props(displayFlex), mergeOn.props(displayFlex))
    assert.deepEqual(mergeOn.props(mergeOn.residualVariable('--x', 3)), {
        className: '',
        style: { '--x': 3 },
    })
})

test('a variable-bearing call with two styles stores no compose entry', () => {
    const firstStyle = handle(bundle('display', 'flex'))
    const secondStyle = handle(bundle('padding', 'p-2'))
    const variable = mergeOn.residualVariable('--x', 1)
    const first = mergeOn.props(firstStyle, secondStyle, variable)
    const second = mergeOn.props(firstStyle, secondStyle, variable)
    assert.deepEqual(first, second)
    assert.notEqual(first, second)
    // Had the variable call written the composed handle, the first compose
    // would already be a hit. It is not: the first call stores no value
    // (promotion) and the second stores, so the two handles differ.
    const composeFirst = mergeOn.compose(firstStyle, secondStyle)
    const composeSecond = mergeOn.compose(firstStyle, secondStyle)
    assert.notEqual(composeFirst, composeSecond)
    assert.equal(mergeOn.compose(firstStyle, secondStyle), composeSecond)
})

test('the empty composition is one shared handle', () => {
    const empty = mergeOn.compose(false, [null, undefined])
    assert.deepEqual(empty, { __txStyle: 1, bundles: [] })
    assert.equal(mergeOn.compose(), empty)
    assert.equal(mergeOn.className(empty), '')
    assert.equal(mergeOn.className(empty, displayFlex), 'flex')
})

test('props returns a fresh object per call, so a caller cannot poison the cache', () => {
    const first = mergeOn.props(displayFlex, padding2)
    const second = mergeOn.props(displayFlex, padding2)
    assert.notEqual(first, second)
    assert.deepEqual(first, second)
    ;(first as { className: string }).className = 'poisoned'
    assert.deepEqual(mergeOn.props(displayFlex, padding2), second)
})

test("precompiled package handles mix with the application's through the cache", () => {
    const pkg = handle(bundle('padding', 'p-8', 'pkg:@acme/ui'))
    const app = handle(bundle('display', 'flex'))
    mergeOn.compose(pkg, app)
    const first = mergeOn.compose(pkg, app)
    assert.equal(mergeOn.compose(pkg, app), first)
    mergeOn.compose(app, pkg)
    assert.equal(mergeOn.compose(app, pkg), mergeOn.compose(app, pkg))
    assert.deepEqual(mergeOn.props(pkg, app), mergeOn.props(pkg, app))
    assert.equal(mergeOn.className(pkg, app), 'p-8 flex')
    assert.equal(mergeOn.className(app, pkg), 'flex p-8')
})

test('a recipe reuses its composed handle through the cache', () => {
    const button = createRecipe({
        base: handle(bundle('display', 'inline-flex')),
        defaultVariants: { tone: 'brand' },
        variants: {
            tone: {
                brand: background,
                danger: handle(bundle('backgroundColor', 'bg-green-500')),
            },
        },
    })
    const xstyle = handle(bundle('backgroundColor', 'bg-emerald-500'))
    button()
    assert.equal(button(), button())
    assert.deepEqual(
        mergeOn.props(button({ tone: 'danger' }), xstyle),
        mergeOn.props(button({ tone: 'danger' }), xstyle)
    )
    assert.equal(
        mergeOn.className(button({ tone: 'danger' }), xstyle),
        'inline-flex bg-emerald-500'
    )
})

test('a narrowing merge is served by identity like any other', () => {
    // placeItems then alignItems keeps both classes (keys-and-merging §4.3).
    const placeItems = handle([
        'placeItems',
        [['place-items-center', ['alignItems', 'justifyItems'], 6]],
    ])
    const alignItems = handle([
        'alignItems',
        [['items-start', ['alignItems'], 6]],
    ])
    assert.equal(
        mergeOn.className(placeItems, alignItems),
        'place-items-center items-start'
    )
    mergeOn.compose(placeItems, alignItems)
    const composed = mergeOn.compose(placeItems, alignItems)
    assert.equal(mergeOn.compose(placeItems, alignItems), composed)
    assert.equal(mergeOn.className(composed), 'place-items-center items-start')
    // The other order removes the narrower class, and is its own identity.
    assert.equal(
        mergeOn.className(alignItems, placeItems),
        'place-items-center'
    )
})
