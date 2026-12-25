/** `tx.condition()`: one variant segment as a computed key, nested like a `$name` block (styling guide "Variants"). */
import { type FormCases, IMPORT, type Rejection, typed } from './cases.ts'

const PRELUDE = `${IMPORT}const childSvg = tx.condition('[&>svg]')
const handle = tx.style({ padding: 'p-2' })
`

const rejection = (
    name: string,
    codes: readonly string[],
    write: string,
    before = ''
): Rejection =>
    typed(`src/conditions/${name}.ts`, codes, `${PRELUDE}${before}`, write)

export const CONDITION_FORMS: FormCases = {
    accepted: {
        'src/conditions/shared.ts': `${IMPORT}export const childSvg = tx.condition('[&>svg]')
`,
        'src/conditions/accepted.ts': `${IMPORT}import { childSvg } from './shared.ts'
import * as c from './shared.ts'

const hovered = tx.condition('[&:hover>svg]')
const checked = tx.condition('has-[:checked]')
export const icon = tx.style({ $hover: { [childSvg]: { opacity: 'opacity-80' } } })
export const outside = tx.style({ [childSvg]: { $hover: { opacity: 'opacity-80' } } })
export const deep = tx.style({ $md: { [c.childSvg]: { [hovered]: { padding: 'p-2' } } } })
export const sheet = tx.create({ root: { [checked]: { opacity: 'opacity-80' }, padding: 'p-2' } })
const part = tx.style({ [childSvg]: { opacity: 'opacity-80' } })
export const spread = tx.style({ ...part, padding: 'p-2' })
export const name: string = tx.className(icon, outside, deep, sheet.root, spread)
`,
    },
    rejected: [
        // TX1102: exactly one non-empty segment, one argument.
        rejection('several_segments', ['TX1102'], "tx.condition('md:hover')"),
        rejection('empty', ['TX1102'], "tx.condition('')"),
        rejection(
            'two_arguments',
            ['TX1102'],
            "tx.condition('[&>svg]', 'hover')"
        ),
        // TX1107: no whitespace inside a condition segment (use _ for spaces).
        rejection(
            'whitespace',
            ['TX1107'],
            "tx.condition('[& .prop-token::after]')"
        ),
        // TX1001: a segment is a string literal.
        rejection(
            'not_static',
            ['TX1001'],
            'tx.condition(segment)',
            'const segment = String(Date.now())\n'
        ),
        // TX1004: a computed key names a tx.condition().
        rejection(
            'string_key',
            ['TX1004'],
            "tx.style({ [key]: { opacity: 'opacity-80' } })",
            "const key = 'padding'\n"
        ),
        rejection(
            'handle_key',
            ['TX1004'],
            "tx.style({ [handle]: { padding: 'p-2' } })"
        ),
        // A condition's nested style is checked like a `$name` block.
        rejection(
            'nested_wrong_class',
            ['TX1203'],
            "tx.style({ [childSvg]: { padding: 'bg-red-500' } })"
        ),
        rejection(
            'nested_wrong_key',
            ['TX1209'],
            "tx.style({ [childSvg]: { colour: 'text-blue-600' } })"
        ),
        // TX1006: a condition is no style.
        rejection('class_name', ['TX1006'], 'tx.className(handle, childSvg)'),
        {
            file: 'src/conditions/spread_arguments.ts',
            codes: ['TX1102'],
            source: `${PRELUDE}const args = ['hover'] as const\nexport const out = tx.condition(...args)\n`,
            reportedAt: 'tx.condition(...args)',
            buildOnly:
                'a spread of a one-element tuple is one argument to TypeScript',
        },
        {
            file: 'src/conditions/inline.ts',
            codes: ['TX1003', 'TX1004'],
            source: `${PRELUDE}export const out = tx.style({ [tx.condition('[&>svg]')]: { opacity: 'opacity-80' } })\n`,
            reportedAt: 'export const out',
            buildOnly:
                'where a call is written (a top-level const) is not part of its type',
        },
    ],
}
