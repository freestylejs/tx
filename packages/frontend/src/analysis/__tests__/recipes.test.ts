/**
 * Recipes (styling guide "Recipes and slots"): `tx.recipe` / `tx.slotRecipe` configurations as `RecipeConfig`.
 * Styles are declared handles or inline `tx.style({...})` calls, the latter only in a recipe that initializes a
 * top-level const; a plain object is TX1006 and only a choice may be `{}`.
 */
import { describe, expect, test } from 'vitest'
import type { RecipeConfig, ValueNode } from '../module_analysis.ts'
import { analyze, callOf, codes, FACADE, problems, slice } from './support.ts'

const BUTTON = `${FACADE}const base = tx.style({ display: 'inline-flex' })
const button = tx.recipe({
    base,
    variants: {
        tone: {
            primary: tx.style({ backgroundColor: 'bg-blue-600' }),
            quiet: tx.style({ backgroundColor: 'bg-transparent' }),
        },
        full: { true: tx.style({ width: 'w-full' }), false: {} },
    },
    defaultVariants: { tone: 'primary', full: false },
    compoundVariants: [
        { when: { tone: 'quiet', full: true }, use: tx.style({ fontWeight: 'font-semibold' }) },
    ],
})
`

function recipeOf(text: string, id: number): RecipeConfig {
    const analysis = analyze(text)
    const call = analysis.calls[id]
    if (call?.method !== 'recipe' && call?.method !== 'slotRecipe')
        throw new Error(`call ${id} is ${call?.method}`)
    if (call.recipe === null) throw new Error('unreadable recipe')
    return call.recipe
}

/** What a style value refers to: a call id or a local name. */
const target = (value: ValueNode): string =>
    value.kind === 'call'
        ? `call ${value.call}`
        : value.kind === 'local'
          ? value.name
          : value.kind

describe('tx.recipe()', () => {
    test('base, axes, choices, defaults and compounds as written; inline styles are calls of their own', () => {
        const analysis = analyze(BUTTON)
        expect(codes(analysis)).toEqual([])
        const call = callOf(analysis, 1, 'recipe')
        expect(call.declaration).toBe('button')
        const recipe = call.recipe!
        expect(recipe.slots).toBeNull()
        expect(recipe.base.map((style) => target(style.value))).toEqual([
            'base',
        ])
        expect(
            recipe.axes.map((axis) => [
                axis.name.value,
                axis.choices.map((choice) => [
                    choice.name.value,
                    choice.styles.map((style) => target(style.value)),
                ]),
            ])
        ).toEqual([
            [
                'tone',
                [
                    ['primary', ['call 2']],
                    ['quiet', ['call 3']],
                ],
            ],
            [
                'full',
                [
                    ['true', ['call 4']],
                    ['false', []],
                ],
            ],
        ])
        expect(
            recipe.defaults.map((selection) => [
                selection.axis.value,
                selection.value,
            ])
        ).toEqual([
            ['tone', 'primary'],
            ['full', false],
        ])
        expect(recipe.compounds).toHaveLength(1)
        expect(
            recipe.compounds[0]!.when.map((selection) => selection.value)
        ).toEqual(['quiet', true])
        // The inline styles are placed, with no declaration of their own.
        for (const id of [2, 3, 4, 5])
            expect(callOf(analysis, id, 'style').declaration).toBeNull()
        expect(slice(BUTTON, recipe.axes[1]!.choices[0]!.name.range)).toBe(
            'true'
        )
    })

    test('a plain object in place of a style is TX1006, at that field', () => {
        const text = `${FACADE}const badge = tx.recipe({
    variants: { tone: { info: { backgroundColor: 'bg-blue-600' } } },
})
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([
            'TX1006 A recipe takes styles, not plain objects: wrap it in tx.style({...})',
        ])
        expect(analysis.diagnostics[0]!.location?.line).toBe(3)
        expect(recipeOf(text, 0).axes[0]!.choices[0]!.styles).toEqual([])
    })

    test('only a choice may be {}: an empty base or compound use is TX1006', () => {
        const analysis = analyze(
            `${FACADE}const r = tx.recipe({ base: {}, compoundVariants: [{ when: {}, use: {} }] })\n`
        )
        expect(codes(analysis)).toEqual(['TX1006', 'TX1006'])
    })

    test('an inline style needs the recipe to initialize a top-level const: TX1006 otherwise', () => {
        const analysis = analyze(
            `${FACADE}export const kit = { button: tx.recipe({ base: tx.style({ display: 'flex' }) }) }\n`
        )
        expect(codes(analysis)).toEqual(['TX1003', 'TX1006'])
    })

    test('options are the documented ones; names are static; selections are literals', () => {
        const analysis = analyze(
            `${FACADE}declare const tone: string, key: string
const r = tx.recipe({
    variants: { size: { sm: tx.style({ padding: 'p-2' }) } },
    defaultVariants: { size: tone },
    slots: ['root'],
})
const q = tx.recipe({ variants: { [key]: {} } })
const p = tx.recipe(config)
`
        )
        expect(codes(analysis)).toEqual([
            'TX1001',
            'TX1001',
            'TX1004',
            'TX1001',
        ])
    })
})

describe('tx.slotRecipe()', () => {
    test('each part is an object of the declared slots; another key is TX1006', () => {
        const text = `${FACADE}const card = tx.slotRecipe({
    slots: ['root', 'title'],
    base: { root: tx.style({ display: 'grid' }), title: tx.style({ fontWeight: 'font-medium' }) },
    variants: {
        tone: { alert: { root: tx.style({ backgroundColor: 'bg-red-50' }), body: tx.style({ color: 'text-red-700' }) }, calm: {} },
    },
    defaultVariants: { tone: 'calm' },
})
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([
            'TX1006 body is not a slot: the slots are root, title',
        ])
        const recipe = recipeOf(text, 0)
        expect(recipe.slots?.map((slot) => slot.value)).toEqual([
            'root',
            'title',
        ])
        expect(recipe.base.map((style) => style.slot?.value)).toEqual([
            'root',
            'title',
        ])
        expect(
            recipe.axes[0]!.choices.map((choice) =>
                choice.styles.map((style) => style.slot?.value)
            )
        ).toEqual([['root'], []])
    })

    test('slots are a non-empty array of string literals: TX1001 otherwise', () => {
        expect(
            codes(
                analyze(`${FACADE}const card = tx.slotRecipe({ slots: [] })\n`)
            )
        ).toEqual(['TX1001'])
    })
})
