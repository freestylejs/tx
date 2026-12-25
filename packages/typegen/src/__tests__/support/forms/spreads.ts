/** Spreading a style written as an object into another (styling guide "Sharing styles", keys-and-merging §4.6). */
import { type FormCases, IMPORT, type Rejection, typed } from './cases.ts'

const PRELUDE = `${IMPORT}const part = tx.style({ cursor: 'cursor-pointer', $hover: { opacity: 'opacity-90' } })
const button = tx.style({ display: 'inline-flex' })
`

const file = (name: string) => `src/spreads/${name}.ts`

const rejection = (
    name: string,
    code: string,
    write: string,
    before = ''
): Rejection => typed(file(name), [code], `${PRELUDE}${before}`, write)

/** A rejection the types cannot express: the module compiles to `codes` on the line of `reportedAt`. */
const buildOnly = (
    name: string,
    codes: readonly string[],
    body: string,
    reportedAt: string,
    reason: string,
    extra?: Readonly<Record<string, string>>
): Rejection => ({
    file: file(name),
    codes,
    source: `${PRELUDE}${body}`,
    reportedAt,
    buildOnly: reason,
    ...(extra === undefined ? {} : { extra }),
})

const HANDLE_TYPE =
    'a style handle spreads at the type level; the build reads the object a style was written with'

export const SPREAD_FORMS: FormCases = {
    accepted: {
        'src/spreads/shared.ts': `${IMPORT}export const shared = tx.style({ padding: 'p-2' })
`,
        'src/spreads/accepted.ts': `${IMPORT}import { shared } from './shared.ts'
import * as parts from './shared.ts'

const part = tx.style({
    cursor: 'cursor-pointer',
    $hover: { opacity: 'opacity-90' },
})
const childSvg = tx.condition('[&>svg]')
const sheet = tx.create({
    root: { ...part, padding: 'p-2' },
    card: { ...shared, color: 'text-blue-600' },
})
const control = tx.defineStyleContract('Spread.control', { keys: ['backgroundColor', 'color'] })
const quietControl = control.style({ backgroundColor: 'bg-white' })
export const button = tx.style({ ...part, display: 'inline-flex' })
export const quiet = tx.style({ ...part, cursor: 'cursor-default' })
export const wide = tx.style({ $md: { ...part } })
export const icon = tx.style({ [childSvg]: { ...part } })
export const member = tx.style({ ...sheet.card, display: 'inline-flex' })
export const deeper = tx.style({ ...button, color: 'text-blue-600' })
export const fromModule = tx.style({ ...parts.shared, ...shared })
export const fromContract = tx.style({ ...quietControl, color: 'text-gray-900' })
export const contracted = control.style({ ...quietControl, color: 'text-gray-900' })
export const chip = tx.recipe({
    base: tx.style({ ...part, display: 'inline-flex' }),
    variants: { tone: { quiet: tx.style({ $hover: { ...shared } }) } },
})
export const name: string = tx.className(part, button, quiet, wide, icon, sheet.root, member, deeper)
export const props = tx.props(fromModule, fromContract, contracted, chip({ tone: 'quiet' }))
`,
    },
    rejected: [
        // A style is spread as written; a value that is no written style is not.
        rejection(
            'spread_loose',
            'TX1002',
            'tx.style({ ...loose })',
            "const loose = { padding: 'p-2' }\n"
        ),
        buildOnly(
            'spread_as_const',
            ['TX1002'],
            "const base = { padding: 'p-2' } as const\nexport const out = tx.style({ ...base })\n",
            '...base',
            'an `as const` object has a style object type; only a style written with tx.style, a tx.create member or contract.style is spread'
        ),
        buildOnly(
            'spread_sheet',
            ['TX1002'],
            "const sheet = tx.create({ root: { display: 'inline-flex' } })\nexport const out = tx.style({ ...sheet })\n",
            '...sheet',
            'a tx.create() result types as a plain record of handles, so `keyof typeof sheet` stays the style names'
        ),
        buildOnly(
            'spread_compose',
            ['TX1002'],
            'const both = tx.compose(part, button)\nexport const out = tx.style({ ...both })\n',
            '...both',
            HANDLE_TYPE
        ),
        buildOnly(
            'spread_recipe_call',
            ['TX1002'],
            "const chip = tx.recipe({ base: part, variants: { tone: { quiet: button } } })\nexport const out = tx.style({ ...chip({ tone: 'quiet' }) })\n",
            '...chip',
            HANDLE_TYPE
        ),
        buildOnly(
            'spread_runtime',
            ['TX1002'],
            'const picked = [part, button][0]!\nexport const out = tx.style({ ...picked })\n',
            '...picked',
            HANDLE_TYPE
        ),
        buildOnly(
            'outside_entry',
            ['TX1002'],
            "import { part as outside } from '../../shared/part.ts'\nexport const out = tx.style({ ...outside, display: 'inline-flex' })\n",
            '...outside',
            "a style handle spreads at the type level; a module outside the entry's module set is a run-time import",
            {
                'shared/part.ts': `${IMPORT}export const part = tx.style({ cursor: 'cursor-pointer' })\n`,
            }
        ),
        // A style spreads itself (TypeScript rejects the self-reference too).
        rejection('self_spread', 'TX1005', 'tx.style({ ...out })'),
        // A style is written in place: a name is no style object.
        buildOnly(
            'style_of_handle',
            ['TX1001'],
            'export const out = tx.style(button)\n',
            'tx.style(button)',
            'a style handle has a style object type (every key is optional); the build reads only an object written in place'
        ),
        buildOnly(
            'create_member_handle',
            ['TX1001'],
            'export const out = tx.create({ root: button })\n',
            'root: button',
            'a style handle has a style object type (every key is optional); the build reads only an object written in place'
        ),
    ],
}
