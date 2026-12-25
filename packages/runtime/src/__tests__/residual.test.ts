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

// A bundle is `[key, classes, origin?]`, a class `[candidate, cells, flags]`
// (keys-and-merging §8). A marker has no key and no cells.
const DISPLAY = 'display'
const BACKGROUND = 'backgroundColor'
const handle = (...bundles: ResidualStyleBundle[]): ResidualStyleHandle => ({
    __txStyle: 1,
    bundles,
})
const display = (candidate: string): ResidualStyleBundle => [
    DISPLAY,
    [[candidate, [DISPLAY], 0]],
]
const background = (candidate: string): ResidualStyleBundle => [
    BACKGROUND,
    [[candidate, [BACKGROUND], 0]],
]
const marker = (candidate: string): ResidualStyleBundle => [
    null,
    [[candidate, [], 0]],
]
const flex = handle(display('flex'))
const blue = handle(background('bg-blue-500'))
const red = handle(background('bg-red-500'))
const group = handle(marker('group'))

test('residual merge resolves direct bundles without a manifest dictionary', () => {
    assert.deepEqual(props(flex, blue), {
        className: 'flex bg-blue-500',
    })
    assert.equal(className(blue, red), 'bg-red-500')

    const composed = compose(flex, blue, red, group)
    assert.deepEqual(composed, {
        __txStyle: 1,
        bundles: [display('flex'), background('bg-red-500'), marker('group')],
    })
})

test('a composed handle carries only its merged bundles', () => {
    const empty = compose(false)
    assert.deepEqual(empty, { __txStyle: 1, bundles: [] })
    assert.deepEqual(compose(flex, empty), {
        __txStyle: 1,
        bundles: [display('flex')],
    })
})

test('residual variables bind direct CSS names', () => {
    assert.deepEqual(
        props(flex, residualVariable('--tx-app-progress', '42%')),
        {
            className: 'flex',
            style: { '--tx-app-progress': '42%' },
        }
    )
    assert.deepEqual(residualVariable('--tx-ui-fill', 0), {
        __txVariable: 1,
        name: '--tx-ui-fill',
        value: 0,
    })
})

test("a precompiled package's values compose with any entry's by key", () => {
    // A package's handles are the same shape as the application's: the later
    // assignment replaces the package's, whatever entry the caller compiles.
    const packageBlue = blue
    const packageWidth = residualVariable('--tx-ui-fill', '40px')
    assert.deepEqual(props(packageBlue, packageWidth, red), {
        className: 'bg-red-500',
        style: { '--tx-ui-fill': '40px' },
    })
    const pick = createRecipe({
        base: packageBlue,
        variants: { tone: { admin: red } },
    })
    assert.equal(className(pick({ tone: 'admin' })), 'bg-red-500')
})

test('recipe residuals retain only referenced handles and compose caller overrides', () => {
    const button = createRecipe({
        base: flex,
        defaultVariants: { tone: 'brand' },
        variants: { tone: { brand: blue, danger: red } },
        compoundVariants: [{ when: { tone: 'danger' }, use: group }],
    })

    assert.equal(className(button()), 'flex bg-blue-500')
    assert.equal(className(button({ tone: 'danger' })), 'flex bg-red-500 group')
    assert.equal(className(button({}, red)), 'flex bg-red-500')
})

test('an axis passed as undefined keeps its default variant, as when omitted', () => {
    // A wrapper forwarding an omitted optional prop: `button({ tone })`.
    const button = createRecipe({
        base: flex,
        defaultVariants: { tone: 'brand' },
        variants: { tone: { brand: blue, danger: red } },
        compoundVariants: [{ when: { tone: 'brand' }, use: group }],
    })
    assert.equal(className(button({ tone: undefined })), className(button()))
    assert.equal(
        className(button({ tone: undefined })),
        'flex bg-blue-500 group'
    )
    const card = createSlotRecipe({
        slots: ['root'] as const,
        defaultVariants: { tone: 'danger' },
        variants: { tone: { brand: { root: blue }, danger: { root: red } } },
    })
    assert.equal(className(card({ tone: undefined }).root), 'bg-red-500')
})

test('an empty recipe choice adds no style', () => {
    const toggle = createRecipe({
        base: flex,
        defaultVariants: { open: false },
        variants: { open: { true: blue, false: {} } },
    })

    assert.equal(className(toggle()), 'flex')
    assert.equal(className(toggle({ open: false })), 'flex')
    assert.equal(className(toggle({ open: true })), 'flex bg-blue-500')
    const closed = createRecipe({
        variants: { open: { true: blue, false: {} } },
    })
    assert.deepEqual(closed({ open: false }).bundles, [])
})

test('a recipe with nothing selected returns the empty handle', () => {
    const button = createRecipe({
        variants: { tone: { active: blue } },
    })

    assert.deepEqual(button({}), { __txStyle: 1, bundles: [] })
})

test('slot recipe residuals select per-slot bundles without a Cartesian table', () => {
    const button = createSlotRecipe({
        slots: ['root', 'icon'] as const,
        base: { root: flex, icon: blue },
        variants: {
            danger: {
                true: { icon: red },
                false: {},
            },
        },
    })

    const selected = button({ danger: true })
    assert.equal(className(selected.root), 'flex')
    assert.equal(className(selected.icon), 'bg-red-500')
})

test('compose merges class by class and keeps each survivor with its key and origin', () => {
    const placeItems: ResidualStyleBundle = [
        'placeItems',
        [['place-items-center', ['alignItems', 'justifyItems'], 6]],
    ]
    const alignItems: ResidualStyleBundle = [
        'alignItems',
        [['items-start', ['alignItems'], 6]],
    ]
    // Narrowing: both stay, in write order.
    assert.deepEqual(compose(handle(placeItems), handle(alignItems)), {
        __txStyle: 1,
        bundles: [placeItems, alignItems],
    })
    // The wider class written last removes the narrower one.
    assert.deepEqual(compose(handle(alignItems), handle(placeItems)), {
        __txStyle: 1,
        bundles: [placeItems],
    })
    // A bundle that loses one class keeps the other, its key and its origin.
    const bundle: ResidualStyleBundle = [
        'padding',
        [
            ['p-4', ['paddingTop', 'paddingRight'], 0],
            ['text-sm', ['fontSize'], 0],
        ],
        'pkg:@acme/ui',
    ]
    const overlap: ResidualStyleBundle = [
        'utilities.recipe',
        [['pt-2', ['paddingTop'], 0]],
    ]
    assert.deepEqual(compose(handle(bundle), handle(overlap)), {
        __txStyle: 1,
        bundles: [
            ['padding', [['text-sm', ['fontSize'], 0]], 'pkg:@acme/ui'],
            overlap,
        ],
    })
})

test('recipes and slot recipes handle prototype-named axes, values and slots as own properties', () => {
    const protoKeys = ['__proto__', 'constructor', 'toString'] as const
    const recipe = createRecipe({
        base: flex,
        defaultVariants: Object.fromEntries([['__proto__', 'constructor']]),
        variants: Object.fromEntries([
            [
                '__proto__',
                Object.fromEntries([
                    ['constructor', blue],
                    ['toString', red],
                ]),
            ],
            ['constructor', Object.fromEntries([['__proto__', group]])],
            ['toString', Object.fromEntries([['__proto__', red]])],
        ]),
        compoundVariants: [
            {
                when: Object.fromEntries([
                    ['__proto__', 'toString'],
                    ['constructor', '__proto__'],
                ]),
                use: group,
            },
        ],
    })

    assert.equal(className(recipe()), 'flex bg-blue-500')
    assert.equal(
        className(
            recipe(
                Object.fromEntries([
                    ['__proto__', 'toString'],
                    ['constructor', '__proto__'],
                ])
            )
        ),
        'flex bg-red-500 group'
    )
    // Unknown prototype-named choice values do not resolve Object.prototype methods.
    assert.equal(
        className(recipe(Object.fromEntries([['toString', 'hasOwnProperty']]))),
        'flex bg-blue-500'
    )

    // Selection-only __proto__ axis (no defaultVariants) still binds as an own property.
    const noDefaults = createRecipe({
        variants: Object.fromEntries([
            ['__proto__', Object.fromEntries([['toString', red]])],
        ]),
    })
    assert.equal(
        className(noDefaults(Object.fromEntries([['__proto__', 'toString']]))),
        'bg-red-500'
    )

    const slotRecipe = createSlotRecipe<string>({
        slots: [...protoKeys, 'root'],
        base: Object.fromEntries([['root', flex]]),
        defaultVariants: Object.fromEntries([['__proto__', 'toString']]),
        variants: Object.fromEntries([
            [
                '__proto__',
                Object.fromEntries([
                    [
                        'toString',
                        Object.fromEntries([
                            ['__proto__', blue],
                            ['constructor', red],
                            ['toString', group],
                        ]),
                    ],
                ]),
            ],
        ]),
    })

    const selected = slotRecipe(
        Object.fromEntries([['__proto__', 'toString']]),
        Object.fromEntries([['constructor', group]])
    )
    for (const key of [...protoKeys, 'root'])
        assert.equal(Object.hasOwn(selected, key), true, `own slot ${key}`)
    assert.equal(className(selected['__proto__']), 'bg-blue-500')
    assert.equal(className(selected['constructor']), 'bg-red-500 group')
    assert.equal(className(selected['toString']), 'group')
    assert.equal(className(selected['root']), 'flex')
})
