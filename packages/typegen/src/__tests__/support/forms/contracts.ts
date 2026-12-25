/**
 * Style Contracts (styling guide "Style Contracts", keys-and-merging §6): `tx.defineStyleContract(name, { keys })`, values
 * built with `const value = contract.style({...})` in any module, `tx.Infer<typeof contract>` as a prop type, and
 * `tx.compose` of one contract's values staying a value of that contract. Every contract has its own name in the entry.
 */
import { type FormCases, IMPORT, type Rejection, typed } from './cases.ts'

const PRELUDE = `${IMPORT}import { inputXstyle, Input } from './input.ts'
const handle = tx.style({ padding: 'p-2' })
`

const file = (name: string) => `src/contracts/${name}.ts`

const rejection = (
    name: string,
    codes: readonly string[],
    write: string,
    before = ''
): Rejection => typed(file(name), codes, `${PRELUDE}${before}`, write)

/** A rejection the types cannot express: the module compiles to `codes` on the line of `reportedAt`. */
const buildOnly = (
    name: string,
    codes: readonly string[],
    body: string,
    reason: string,
    reportedAt = 'export const out'
): Rejection => ({
    file: file(name),
    codes,
    source: `${PRELUDE}${body}`,
    reportedAt,
    buildOnly: reason,
})

/** A write only the types reject: the compiler sees a run-time value. */
const typesOnly = (
    name: string,
    write: string,
    reason: string,
    before = ''
): Rejection => ({ ...rejection(name, [], write, before), typesOnly: reason })

export const CONTRACT_FORMS: FormCases = {
    accepted: {
        'src/contracts/input.ts': `${IMPORT}
export const inputXstyle = tx.defineStyleContract('@acme/react/Input.xstyle', {
    keys: ['backgroundColor', 'color', 'borderColor', 'boxShadow'],
})
export type InputXstyle = tx.Infer<typeof inputXstyle>
export const inputBase = inputXstyle.style({ backgroundColor: 'bg-white', color: 'text-gray-900' })
export function Input(props: { readonly xstyle?: InputXstyle }) {
    return tx.props(inputBase, props.xstyle)
}
`,
        'src/contracts/index.ts': `export { inputXstyle, Input } from './input.ts'
export type { InputXstyle } from './input.ts'
`,
        // A namespace import designates the contract; its value is certified like a named import's.
        'src/contracts/namespaced.ts': `import * as ui from './input.ts'

export const quiet = ui.inputXstyle.style({ color: 'text-gray-700' })
`,
        // Tailwind writes [.x] as &:is(.x): an element condition, so a contract takes it.
        'src/contracts/element_condition.ts': `${IMPORT}import { inputXstyle } from './input.ts'

const themed = tx.condition('[.theme-x]')
export const themedValue = inputXstyle.style({ [themed]: { color: 'text-white' } })
`,
        'src/contracts/accepted.ts': `${IMPORT}import { inputXstyle, Input, type InputXstyle } from './index.ts'
import { inputXstyle as direct } from './input.ts'

export const danger = inputXstyle.style({
    borderColor: 'border-red-500',
    $focusVisible: { borderColor: 'border-red-700' },
})
const focused = tx.condition('focus-within')
export const ring = direct.style({
    boxShadow: 'shadow-sm',
    borderColor: 'border-t-red-500',
    $hover: { boxShadow: 'ring-1' },
    $md: { $hover: { color: 'text-red-700' } },
    [focused]: { backgroundColor: 'bg-red-50' },
    $open: { borderColor: 'border-red-700' },
})
export const both = tx.compose(danger, ring)
export const maybe = tx.compose(danger, false, null)
const typed: InputXstyle = both
export const field = Input({ xstyle: both })
export const listed = Input({ xstyle: [danger, false, maybe] })
export const again = Input({ xstyle: typed })
export const cardXstyle = tx.defineStyleContract('Card.xstyle', { keys: ['padding', 'width', 'height'] })
export const roomy = cardXstyle.style({ padding: 'pt-2', width: 'size-4', height: 'h-8' })
export const name: string = tx.className(danger, roomy)
export const props = tx.props(ring, roomy)
`,
    },
    rejected: [
        // The config: keys only, each a key.
        rejection(
            'not_a_key',
            ['TX1209'],
            "tx.defineStyleContract('C.notAKey', { keys: ['paddingInline'] })"
        ),
        rejection(
            'utilities_key',
            ['TX1209'],
            "tx.defineStyleContract('C.utilities', { keys: ['utilities'] })"
        ),
        rejection(
            'families',
            ['TX1001'],
            "tx.defineStyleContract('C.families', { families: ['color'] })"
        ),
        rejection(
            'extra_option',
            ['TX1001'],
            "tx.defineStyleContract('C.extra', { keys: ['color'], strict: true })"
        ),
        rejection(
            'no_keys',
            ['TX1001'],
            "tx.defineStyleContract('C.none', { keys: [] })"
        ),
        rejection(
            'key_not_literal',
            ['TX1001'],
            "tx.defineStyleContract('C.dynamic', { keys: [key] })",
            'const key = String(Date.now())\n'
        ),
        rejection(
            'name_not_literal',
            ['TX1001'],
            "tx.defineStyleContract(label, { keys: ['color'] })",
            'const label = String(Date.now())\n'
        ),
        // A value: every class admitted by the keys, on every path (TX1301).
        rejection(
            'outside_keys',
            ['TX1301'],
            "inputXstyle.style({ padding: 'p-8' })"
        ),
        rejection(
            'outside_keys_variant',
            ['TX1301'],
            "inputXstyle.style({ $hover: { padding: 'p-8' } })"
        ),
        rejection(
            'outside_keys_condition',
            ['TX1301'],
            "inputXstyle.style({ [focused]: { padding: 'p-8' } })",
            "const focused = tx.condition('focus-within')\n"
        ),
        // The element itself (TX1302), no utilities class (TX1304), no variable (TX1305).
        rejection(
            'pseudo_element_variant',
            ['TX1302'],
            "inputXstyle.style({ $placeholder: { color: 'text-gray-400' } })"
        ),
        rejection(
            'marker_variant',
            ['TX1302'],
            "inputXstyle.style({ $marker: { color: 'text-gray-400' } })"
        ),
        rejection(
            'utilities_class',
            ['TX1304'],
            "inputXstyle.style({ utilities: '[--card-gap:12px]' })"
        ),
        rejection(
            'variable',
            ['TX1305'],
            'inputXstyle.style({ color: tint.ref })',
            "const tint = tx.css.variable('color', { name: 'tint_contract' })\n"
        ),
        // The contract is no style, and has style() only.
        rejection('contract_as_style', ['TX1003'], 'tx.props(inputXstyle)'),
        rejection(
            'other_method',
            ['TX1006'],
            "inputXstyle.extend({ color: 'text-white' })"
        ),
        // A prop typed tx.Infer<typeof contract> takes that contract's values only.
        typesOnly(
            'open_handle_prop',
            'Input({ xstyle: handle })',
            'a prop is a run-time value; the contract is in its type'
        ),
        typesOnly(
            'other_contract_prop',
            'Input({ xstyle: other })',
            'a prop is a run-time value; the contract is in its type',
            "const otherXstyle = tx.defineStyleContract('C.other', { keys: ['color'] })\nconst other = otherXstyle.style({ color: 'text-white' })\n"
        ),
        typesOnly(
            'mixed_compose_prop',
            'Input({ xstyle: tx.compose(value, handle) })',
            'a composition with an open handle is a plain handle; a prop is a run-time value',
            "const value = inputXstyle.style({ color: 'text-white' })\n"
        ),
        {
            file: file('infer_of_style'),
            codes: [],
            source: `${PRELUDE}// @ts-expect-error types only\nexport type Out = tx.Infer<typeof inputXstyle.style>\n`,
            typesOnly:
                'tx.Infer takes the contract itself; its style method is no artifact (a type has no build)',
        },
        rejection(
            'class_targets_other_element',
            ['TX1302'],
            "inputXstyle.style({ color: 'placeholder-gray-400' })"
        ),
        // Where a contract value is written, and an open condition's target, are not parts of a type.
        buildOnly(
            'inline_value',
            ['TX1003'],
            "export const out = tx.props(inputXstyle.style({ color: 'text-white' }))\n",
            'where a call is written (a top-level const) is not part of its type'
        ),
        buildOnly(
            'value_in_function',
            ['TX1003'],
            "export const out = () => inputXstyle.style({ color: 'text-white' })\n",
            'where a call is written (a top-level const) is not part of its type'
        ),
        buildOnly(
            'destructured',
            ['TX1003'],
            'const { style } = inputXstyle\nexport const out = style\n',
            'destructuring a method is not part of its type',
            'const { style }'
        ),
        buildOnly(
            'element_access',
            ['TX1003'],
            "export const out = inputXstyle['style']\n",
            'element access names the same member as property access'
        ),

        buildOnly(
            'condition_targets_other_element',
            ['TX1302'],
            "const childSvg = tx.condition('[&>svg]')\nexport const out = inputXstyle.style({ [childSvg]: { color: 'text-white' } })\n",
            'a tx.condition() key is typed by its segment; which element it targets is a fact of its CSS'
        ),
        buildOnly(
            'variant_prefix_targets_other_element',
            ['TX1302'],
            "export const out = inputXstyle.style({ color: 'placeholder:text-gray-400' })\n",
            'a variant prefix in a value is one loose pattern per key; its target is a fact of its CSS'
        ),
        buildOnly(
            'export_default',
            ['TX1003'],
            "export default inputXstyle.style({ color: 'text-white' })\n",
            'how a value is exported is not part of its type',
            'export default'
        ),
        buildOnly(
            'namespace_inline',
            ['TX1003'],
            "import * as ui from './input.ts'\nexport const out = tx.props(ui.inputXstyle.style({ color: 'text-white' }))\n",
            'where a call is written (a top-level const) is not part of its type'
        ),
    ],
}
