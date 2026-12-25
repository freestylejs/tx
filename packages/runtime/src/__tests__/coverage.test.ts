import assert from 'node:assert/strict'
import {
    className,
    compose,
    props,
    type ResidualStyleBundle,
    type ResidualStyleHandle,
    residualVariable,
} from '@tailwind-x/runtime/merge'
import { createRecipe, createSlotRecipe } from '@tailwind-x/runtime/recipe'
import { test } from 'vitest'

// A bundle is `[key, classes, origin?]`, a class `[candidate, cells, flags]`.
// Markers and verbatim utilities have no key and no cells and only append.
const DISPLAY = 'display'
const BACKGROUND = 'backgroundColor'
const SIZE = 'size'
const COLOR = 'color'

function style(
    key: string,
    candidate: string,
    cells: readonly string[] = [key]
): ResidualStyleHandle {
    return { __txStyle: 1, bundles: [[key, [[candidate, cells, 0]]]] }
}

const appended = (...candidates: string[]): ResidualStyleBundle => [
    null,
    candidates.map((candidate) => [candidate, [], 0]),
]

const marker = (candidate: string): ResidualStyleHandle => ({
    __txStyle: 1,
    bundles: [appended(candidate)],
})

const EMPTY = { __txStyle: 1, bundles: [] }

test('a value that is not a generated handle or variable binding adds nothing', () => {
    // The public types admit only generated values; the runtime does not
    // re-check them, and anything else contributes no class.
    const valid = style(DISPLAY, 'flex')
    assert.equal(className({} as never), '')
    assert.equal(className('flex' as never), '')
    assert.equal(
        className(valid, 'grid' as never, { nope: true } as never),
        'flex'
    )
    assert.deepEqual(compose('not-a-residual' as never), EMPTY)
    assert.deepEqual(props(0 as never, valid), { className: 'flex' })
})

test('runtime flattening, replacement, append order, deduplication and CSS variable ordering stay deterministic', () => {
    const replaceOld = style(BACKGROUND, 'bg-blue-500')
    const replaceNew = style(BACKGROUND, 'bg-red-500')
    const group = marker('group')
    const verbatim: ResidualStyleHandle = {
        __txStyle: 1,
        bundles: [appended('hover:underline', 'hover:underline')],
    }

    const nested = compose([
        false,
        null,
        undefined,
        [replaceOld, [group]],
        replaceNew,
        verbatim,
    ])
    assert.deepEqual(nested.bundles, [
        appended('group'),
        [BACKGROUND, [['bg-red-500', [BACKGROUND], 0]]],
        appended('hover:underline', 'hover:underline'),
    ])
    assert.equal(className(nested), 'group bg-red-500 hover:underline')

    assert.deepEqual(
        props(
            false,
            [nested, null],
            residualVariable('--z', 1),
            residualVariable('--a', 'first'),
            residualVariable('--a', 'last')
        ),
        {
            className: 'group bg-red-500 hover:underline',
            style: { '--a': 'last', '--z': 1 },
        }
    )
    assert.deepEqual(props(residualVariable('--only', 2)), {
        className: '',
        style: { '--only': 2 },
    })
    assert.deepEqual(props(false, null, undefined), { className: '' })
})

test('nothing composed is the empty handle', () => {
    assert.deepEqual(compose(), EMPTY)
    assert.deepEqual(compose(false, [null, undefined]), EMPTY)
    assert.deepEqual(compose(false, style(DISPLAY, 'flex')).bundles, [
        [DISPLAY, [['flex', [DISPLAY], 0]]],
    ])
    assert.equal(className(compose(false)), '')
})

test('recipe selection covers base, defaults, unknown choices, compounds and caller values', () => {
    const flex = style(DISPLAY, 'flex')
    const grid = style(DISPLAY, 'grid')

    assert.deepEqual(createRecipe({})(), EMPTY)

    const recipe = createRecipe({
        base: [false, [flex]],
        defaultVariants: { display: 'flex', tone: 'safe' },
        variants: {
            display: { flex, grid },
            tone: { safe: false, unknown: undefined },
        },
        compoundVariants: [
            { when: { display: 'grid', tone: 'danger' }, use: grid },
        ],
    })
    assert.equal(className(recipe()), 'flex')
    assert.equal(className(recipe({ display: 'grid' })), 'grid')
    assert.equal(className(recipe({ display: 'missing' })), 'flex')
    assert.equal(className(recipe({ display: 'grid', tone: 'danger' })), 'grid')
    assert.equal(className(recipe({ tone: 'safe' }, false, null)), 'flex')
})

test('slot recipes cover base, variant, compound, caller override and empty slots', () => {
    const root = style(DISPLAY, 'flex')
    const icon = style(SIZE, 'size-4', ['width', 'height'])
    const danger = style(COLOR, 'text-red-500')
    const override = style(SIZE, 'size-6', ['width', 'height'])

    const recipe = createSlotRecipe({
        slots: ['root', 'icon', 'label'] as const,
        base: { root, icon },
        defaultVariants: { tone: 'safe' },
        variants: {
            tone: {
                safe: { label: false },
                danger: { label: danger },
            },
            size: {
                lg: { icon: override },
            },
        },
        compoundVariants: [
            { when: { tone: 'danger', size: 'lg' }, use: { root: danger } },
            { when: { tone: 'safe' }, use: {} },
        ],
    })

    const selected = recipe(
        { tone: 'danger', size: 'lg' },
        { icon, label: danger }
    )
    assert.equal(className(selected.root), 'flex text-red-500')
    assert.equal(className(selected.icon), 'size-4')
    assert.equal(className(selected.label), 'text-red-500')

    const safe = recipe()
    assert.equal(className(safe.root), 'flex')
    assert.equal(className(safe.icon), 'size-4')
    assert.equal(className(safe.label), '')

    const orphan = createSlotRecipe({ slots: ['orphan'] as const })
    assert.deepEqual(orphan(), { orphan: EMPTY })
})
