/**
 * `tx.css.variable()`, its `.ref` and `.set()`, `tx.member()` with a variable, and `tx.css.raw()` (styling guide
 * "Dynamic values", keys-and-merging §5). Each module declares its variables under its own names, so no two collide in
 * the entry (TX1703) unless the case means them to.
 */
import { type FormCases, IMPORT, type Rejection, typed } from './cases.ts'

const prelude = (
    name: string
) => `${IMPORT}const pad = tx.css.variable('padding', { name: 'pad_${name}' })
const handle = tx.style({ padding: 'p-2' })
`

const file = (name: string) => `src/variables/${name}.ts`

const rejection = (
    name: string,
    codes: readonly string[],
    write: string,
    before = ''
): Rejection => typed(file(name), codes, `${prelude(name)}${before}`, write)

/** A rejection the types cannot express: the module compiles to `codes` on the line of `export const out`. */
const buildOnly = (
    name: string,
    codes: readonly string[],
    write: string,
    reason: string,
    onlyOn?: readonly string[]
): Rejection => ({
    file: file(name),
    codes,
    source: `${prelude(name)}export const out = ${write}\n`,
    reportedAt: 'export const out',
    buildOnly: reason,
    ...(onlyOn === undefined ? {} : { onlyOn }),
})

export const VARIABLE_FORMS: FormCases = {
    accepted: {
        'src/variables/shared.ts': `${IMPORT}export const progress = tx.css.variable('width', { name: 'progress' })
`,
        'src/variables/accepted.ts': `${IMPORT}import { progress } from './shared.ts'

const pad = tx.css.variable('padding', { name: 'pad' })
const tint = tx.css.variable('color', { name: 'tint_1' })
const gap = tx.css.variable('gap', { name: \`row-gap\` })
const bar = tx.style({ height: 'h-2', backgroundColor: 'bg-blue-500', width: progress.ref })
const card = tx.style({ padding: [tx.member('paddingInline', pad.ref), 'py-2'] })
const block = tx.style({ padding: tx.member('paddingBlock', pad.ref), gap: tx.member('rowGap', gap.ref) })
const label = tx.style({ color: tint.ref, $hover: { color: 'text-gray-900' } })
const sheet = tx.create({ root: { padding: pad.ref, $md: { width: progress.ref } } })
const loose = tx.style({ backgroundColor: tx.css.raw('bg-[#fff]'), utilities: tx.css.raw('[--card-gap:12px]') })
export const view = (percent: number, color: string) =>
    tx.props(bar, card, label, sheet.root, loose, progress.set(\`\${percent}%\`), tint.set(color), pad.set(4))
export const name: string = tx.className(bar, card, block, label)
export const composed = tx.compose(bar, loose)
`,
    },
    rejected: [
        // The declaration: a key one of whose roots takes a variable, and one CSS name.
        rejection(
            'not_a_key',
            ['TX1209'],
            "tx.css.variable('paddingInline', { name: 'inline' })"
        ),
        rejection(
            'no_root',
            ['TX1204'],
            "tx.css.variable('display', { name: 'shown' })"
        ),
        // text-(--…) is a colour: no root of fontSize takes a variable.
        rejection(
            'no_qualifying_root',
            ['TX1204'],
            "tx.css.variable('fontSize', { name: 'size' })"
        ),
        rejection(
            'empty_name',
            ['TX1202'],
            "tx.css.variable('width', { name: '' })"
        ),
        rejection(
            'name_with_space',
            ['TX1001'],
            "tx.css.variable('width', { name: 'bar width' })"
        ),
        rejection(
            'name_with_digit_first',
            ['TX1001'],
            "tx.css.variable('width', { name: '2nd' })"
        ),
        rejection(
            'name_not_static',
            ['TX1001'],
            "tx.css.variable('width', { name: label })",
            'const label = String(Date.now())\n'
        ),
        rejection(
            'extra_option',
            ['TX1001'],
            "tx.css.variable('width', { name: 'wide', fallback: '0px' })"
        ),
        rejection('no_options', ['TX1001'], "tx.css.variable('width')"),
        // `.ref` under its own key only; `tx.member` names a direction of that key's group.
        rejection(
            'ref_under_other_key',
            ['TX1203'],
            'tx.style({ width: pad.ref })'
        ),
        rejection(
            'member_of_other_group',
            ['TX1203'],
            "tx.style({ padding: tx.member('marginInline', pad.ref) })"
        ),
        rejection(
            'member_not_a_direction',
            ['TX1203'],
            "tx.style({ padding: tx.member('padding', pad.ref) })"
        ),
        rejection(
            'member_under_other_key',
            ['TX1203'],
            "tx.style({ margin: tx.member('paddingInline', pad.ref) })"
        ),
        // A variable is no style and no class.
        rejection(
            'variable_without_ref',
            ['TX1006'],
            'tx.style({ padding: pad })'
        ),
        rejection('variable_in_props', ['TX1006'], 'tx.props(handle, pad)'),
        // A binding belongs to tx.props.
        rejection(
            'binding_in_class_name',
            ['TX1001'],
            'tx.className(handle, pad.set(4))'
        ),
        rejection(
            'binding_in_compose',
            ['TX1001'],
            'tx.compose(handle, pad.set(4))'
        ),
        rejection('set_on_a_style', ['TX1006'], 'tx.props(handle.set(4))'),
        {
            ...rejection('set_boolean', [], 'tx.props(handle, pad.set(true))'),
            typesOnly:
                'a bound value is a run-time expression; its type is TypeScript’s to check',
        },
        // tx.css.raw: one class, as a literal.
        rejection(
            'raw_not_static',
            ['TX1001'],
            'tx.style({ padding: tx.css.raw(cls) })',
            'const cls = String(Date.now())\n'
        ),
        rejection(
            'raw_two_classes',
            ['TX1201'],
            "tx.style({ padding: tx.css.raw('px-2 py-1') })"
        ),
        buildOnly(
            'raw_under_other_key',
            ['TX1203'],
            "tx.style({ padding: tx.css.raw('bg-red-500') })",
            'tx.css.raw() is the typed escape: the types take any one class, the build checks its key'
        ),
        // Declarations and items are written in place.
        buildOnly(
            'declared_in_function',
            ['TX1003'],
            "() => tx.css.variable('width', { name: 'inner' })",
            'where a call is written (a top-level const) is not part of its type'
        ),
        buildOnly(
            'raw_outside_a_key',
            ['TX1003'],
            "tx.css.raw('p-2')",
            'where a call is written (an item of a key) is not part of its type'
        ),
        buildOnly(
            'member_outside_a_key',
            ['TX1003'],
            "tx.member('paddingInline', pad.ref)",
            'where a call is written (an item of a key) is not part of its type'
        ),
        buildOnly(
            'duplicate_name',
            ['TX1703'],
            "tx.css.variable('padding', { name: 'pad_duplicate_name' })",
            'two declarations of one name are a fact of the entry, not of a type'
        ),
        // 4.0.0 has no pbs-*: no root carries the variable for paddingBlockStart alone. 4.3.3 has one.
        buildOnly(
            'direction_without_a_root',
            ['TX1263'],
            "tx.style({ padding: tx.member('paddingBlockStart', pad.ref) })",
            'whether a direction has a root is checked at build (one loose pattern per key, owner rule)',
            ['4.0.0']
        ),
    ],
}
