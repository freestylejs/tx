/**
 * `tx.recipe()` and `tx.slotRecipe()` (styling guide "Recipes and slots"): configs, selections, slot callers and
 * `tx.Infer`. Every `base`, choice and compound `use` is a declared handle or an inline `tx.style({...})`; only a choice
 * may be `{}`. A style's own classes are the style's checks, so these modules only use classes both edges know.
 */
import { type FormCases, IMPORT, type Rejection, typed } from './cases.ts'

const PRELUDE = `${IMPORT}const handle = tx.style({ padding: 'p-2' })
`

const file = (name: string) => `src/recipes/${name}.ts`

const rejection = (
    name: string,
    codes: readonly string[],
    write: string,
    before = ''
): Rejection => typed(file(name), codes, `${PRELUDE}${before}`, write)

/** A rejection the types cannot express: the module compiles to `codes` on the line of `export const out`. */
const buildOnly = (
    name: string,
    codes: readonly string[],
    write: string,
    reason: string,
    before = ''
): Rejection => ({
    file: file(name),
    codes,
    source: `${PRELUDE}${before}export const out = ${write}\n`,
    reportedAt: 'export const out',
    buildOnly: reason,
})

/** A write only the types reject: the compiler sees a run-time value. */
const typesOnly = (
    name: string,
    write: string,
    reason: string,
    before = ''
): Rejection => ({ ...rejection(name, [], write, before), typesOnly: reason })

const RECIPE = `const r = tx.recipe({ variants: { size: { sm: handle, lg: handle } } })
`
const SLOTS = `const card = tx.slotRecipe({ slots: ['root', 'title'], base: { root: handle } })
`

export const RECIPE_FORMS: FormCases = {
    accepted: {
        'src/recipes/shared.ts': `${IMPORT}export const tone = tx.style({ color: 'text-gray-900' })
`,
        'src/recipes/accepted.ts': `${IMPORT}import { tone } from './shared.ts'

type Handle = ReturnType<typeof tx.style>
const base = tx.style({ display: 'inline-flex', padding: 'p-3', borderRadius: 'rounded-md' })
const both = tx.compose(base, tone)
export const button = tx.recipe({
    base,
    variants: {
        tone: {
            primary: tx.style({ backgroundColor: 'bg-blue-600', color: 'text-white' }),
            quiet: tx.style({ backgroundColor: 'bg-transparent', color: 'text-gray-700' }),
        },
        size: { sm: tx.style({ padding: 'p-2' }), lg: tx.style({ padding: 'p-4' }) },
        full: { true: tx.style({ width: 'w-full' }), false: {} },
    },
    defaultVariants: { tone: 'primary', size: 'sm', full: false },
    compoundVariants: [{ when: { tone: 'quiet', size: 'lg' }, use: tx.style({ fontWeight: 'font-semibold' }) }],
})
export type ButtonProps = tx.Infer<typeof button> & { readonly xstyle?: Handle }
export function Button(props: ButtonProps) {
    const { xstyle, ...choice } = props
    return tx.props(button(choice), xstyle)
}
export const wide = Button({ full: true, size: 'lg', tone: undefined })
export const quietClass: string = tx.className(button({ tone: 'quiet', full: false }))
export const large = tx.props(button({ size: 'lg' }), tone)
export const plain = tx.className(button())
export const shared = tx.recipe({ base: both })
export const open = tx.recipe({ variants: { open: { true: tone } } })
export const opened = tx.className(open({ open: true }), shared())
export const card = tx.slotRecipe({
    slots: ['root', 'title'],
    base: {
        root: tx.style({ display: 'grid', gap: 'gap-2', padding: 'p-4' }),
        title: tx.style({ fontWeight: 'font-medium' }),
    },
    variants: {
        tone: {
            alert: { root: tx.style({ backgroundColor: 'bg-red-50' }), title: tx.style({ color: 'text-red-700' }) },
            calm: {},
        },
    },
    defaultVariants: { tone: 'calm' },
    compoundVariants: [{ when: { tone: 'alert' }, use: { title: tx.style({ fontWeight: 'font-semibold' }) } }],
})
export function Card(props: tx.Infer<typeof card> & { readonly xstyle?: Handle; readonly titleStyle?: Handle }) {
    const slots = card({ tone: props.tone }, { root: props.xstyle, title: props.titleStyle })
    return [tx.props(slots.root), tx.props(slots.title)]
}
export const alert = Card({ tone: 'alert', xstyle: tone })
`,
    },
    rejected: [
        // A recipe takes styles: a plain object is TX1006 at that field; only a choice may be {}.
        rejection(
            'plain_object_choice',
            ['TX1006'],
            "tx.recipe({ variants: { tone: { info: { color: 'text-white' } } } })"
        ),
        rejection(
            'plain_object_base',
            ['TX1006'],
            "tx.recipe({ base: { color: 'text-white' } })"
        ),
        rejection('empty_base', ['TX1006'], 'tx.recipe({ base: {} })'),
        rejection(
            'empty_compound_use',
            ['TX1006'],
            'tx.recipe({ variants: { on: { true: handle } }, compoundVariants: [{ when: { on: true }, use: {} }] })'
        ),
        // Defaults and compounds name declared axes and choices.
        rejection(
            'default_unknown_axis',
            ['TX1006'],
            "tx.recipe({ variants: { size: { sm: handle } }, defaultVariants: { tone: 'quiet' } })"
        ),
        rejection(
            'default_unknown_choice',
            ['TX1006'],
            "tx.recipe({ variants: { size: { sm: handle } }, defaultVariants: { size: 'xl' } })"
        ),
        rejection(
            'compound_unknown_axis',
            ['TX1006'],
            'tx.recipe({ variants: { size: { sm: handle } }, compoundVariants: [{ when: { full: true }, use: handle }] })'
        ),
        rejection(
            'compound_unknown_choice',
            ['TX1006'],
            "tx.recipe({ variants: { size: { sm: handle } }, compoundVariants: [{ when: { size: 'xl' }, use: handle }] })"
        ),
        rejection(
            'default_not_literal',
            ['TX1001'],
            'tx.recipe({ variants: { size: { sm: handle } }, defaultVariants: { size: size } })',
            'const size = String(Date.now())\n'
        ),
        // Values that are no style.
        rejection(
            'sheet_choice',
            ['TX1504'],
            'tx.recipe({ variants: { on: { true: sheet } } })',
            "const sheet = tx.create({ root: { display: 'grid' } })\n"
        ),
        rejection(
            'recipe_choice',
            ['TX1006'],
            'tx.recipe({ variants: { on: { true: r } } })',
            RECIPE
        ),
        rejection('recipe_as_style', ['TX1006'], 'tx.props(r)', RECIPE),
        // Options are the documented ones.
        rejection(
            'unknown_option',
            ['TX1001'],
            "tx.recipe({ variants: { size: { sm: handle } }, slots: ['root'] })"
        ),
        // A slot recipe's parts are objects of its slots; slots are a non-empty literal array.
        rejection(
            'not_a_slot',
            ['TX1006'],
            "tx.slotRecipe({ slots: ['root'], variants: { tone: { alert: { body: handle } } } })"
        ),
        rejection(
            'base_not_a_slot',
            ['TX1006'],
            "tx.slotRecipe({ slots: ['root'], base: { body: handle } })"
        ),
        rejection(
            'slot_plain_object',
            ['TX1006'],
            "tx.slotRecipe({ slots: ['root'], base: { root: { color: 'text-white' } } })"
        ),
        rejection(
            'slot_part_handle',
            ['TX1006'],
            "tx.slotRecipe({ slots: ['root'], base: handle })"
        ),
        rejection(
            'slot_base_empty',
            ['TX1006'],
            "tx.slotRecipe({ slots: ['root'], base: {} })"
        ),
        rejection('slots_empty', ['TX1001'], 'tx.slotRecipe({ slots: [] })'),
        rejection(
            'slots_not_literal',
            ['TX1001'],
            'tx.slotRecipe({ slots: names })',
            "const names: string[] = ['root']\n"
        ),
        // Axis names are static.
        rejection(
            'computed_axis',
            ['TX1004'],
            'tx.recipe({ variants: { [axis]: { sm: handle } } })',
            'const axis = String(Date.now())\n'
        ),
        // A call site's selection and slot caller: a run-time value to the compiler.
        typesOnly(
            'call_unknown_choice',
            "r({ size: 'xl' })",
            'the compiler folds a literal selection unchecked: a choice the recipe lacks selects nothing on its axis',
            RECIPE
        ),
        typesOnly(
            'caller_unknown_slot',
            'card({}, { body: handle })',
            'a slot caller is a run-time value; the slot recipe reads only its slots',
            SLOTS
        ),
        // Where a recipe and its config are written is not part of a type.
        buildOnly(
            'inline_in_object',
            ['TX1003', 'TX1006'],
            "{ button: tx.recipe({ base: tx.style({ display: 'flex' }) }) }",
            'where a call is written (a top-level const) is not part of its type'
        ),
        buildOnly(
            'config_not_in_place',
            ['TX1001'],
            'tx.recipe(config)',
            'a config passed by name has the type of one written in place',
            'const config = { variants: { on: { true: handle } } } as const\n'
        ),
    ],
}
