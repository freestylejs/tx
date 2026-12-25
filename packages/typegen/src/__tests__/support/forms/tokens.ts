/**
 * Tokens and themes (tokens-and-themes guide, public-api §4.1/§4.2/§9, keys-and-merging §5): the token entry's contract
 * and root family (`token_entry.ts`), token references under keys and in `tx.member`, a variant a token breakpoint
 * makes, an override and `attrs`, and the rejections the types share with the compiler. The types are the token
 * entry's (the composed state and its projection), so the table runs on `preparedTypes('tokens')`.
 */
import { TOKEN_SOURCES } from '../token_entry.ts'
import { type FormCases, IMPORT, type Rejection, typed } from './cases.ts'

const prelude = `${IMPORT}import { theme } from '../theme.ts'
import { tokens } from '../tokens.ts'
`

const file = (name: string) => `src/tokens/${name}.ts`

const rejection = (
    name: string,
    codes: readonly string[],
    write: string
): Rejection => typed(file(name), codes, prelude, write)

/** A rejection the types cannot express: the module compiles to `codes` on the line of `export const out`. */
const buildOnly = (
    name: string,
    codes: readonly string[],
    write: string,
    reason: string
): Rejection => ({
    file: file(name),
    codes,
    source: `${prelude}export const out = ${write}\n`,
    reportedAt: 'export const out',
    buildOnly: reason,
})

export const TOKEN_FORMS: FormCases = {
    tokens: true,
    accepted: {
        ...TOKEN_SOURCES,
        'src/tokens/accepted.ts': `${prelude}
export const card = tx.style({
    backgroundColor: tokens.color.surface,
    color: tokens.color.palette.brand[500],
    borderColor: [tokens.color.edge, 'hover:border-red-500'],
    fontSize: tokens.text.body,
    boxShadow: tokens.shadow.card,
    animation: tokens.animate.wiggle,
    outlineColor: tokens.color.focus,
    $hover: { backgroundColor: tokens.color.neutral.strong },
    $tablet: { display: 'flex' },
})
export const sheet = tx.create({ root: { backgroundColor: tokens.color.canvas, color: tokens.color.ink } })
export const brand = tx.createThemeOverride(theme, { color: { accent: ['#ff0000', '#00ff00'], canvas: '#fafafa' } })
export const root = theme.attrs('dark')
export const island = brand.attrs()
export const name: string = tx.className(card, sheet.root)
`,
        // A side of [light, dark] is one value: a string, or { family } for a font stack; the structured text form is shared.
        'src/tokens/pairs.ts': `${prelude}
export const textPair = tx.createThemeOverride(theme, { text: { body: ['1rem', '1.25rem'] } })
const fonts = tx.defineTokens({ font: { brand: tx.token() } })
export const fontTheme = tx.createTheme(
    fonts,
    { font: { brand: [{ family: ['Inter', 'sans-serif'] }, { family: ['Georgia', 'serif'] }] } },
    { root: false }
)
`,
    },
    rejected: [
        // shadow-*, inset-shadow-*, ring-*, … each color another layer: a color token names none of them (§5).
        rejection(
            'color_under_box_shadow',
            ['TX1263'],
            'tx.style({ boxShadow: tokens.color.accent })'
        ),
        // text-accent is a color class: no root of fontSize takes a color token.
        rejection(
            'color_under_font_size',
            ['TX1263'],
            'tx.style({ fontSize: tokens.color.accent })'
        ),
        rejection(
            'text_size_under_background',
            ['TX1263'],
            'tx.style({ backgroundColor: tokens.text.body })'
        ),
        rejection(
            'unknown_token_path',
            ['TX1004'],
            'tx.style({ backgroundColor: tokens.color.accnet })'
        ),
        // A complete family, so the contract is projected and the build reaches the namespace check (alone it is TX1252).
        rejection(
            'unknown_namespace',
            ['TX1251'],
            `tx.defineTokens({ colour: { brand: tx.token() } })
export const colourTheme = tx.createTheme(out, { colour: { brand: '#000000' } }, { root: false })`
        ),
        // The structured text form is shared by both modes: as a side of a pair it is one value per side, not a group.
        rejection(
            'override_text_pair_structured',
            ['TX1001', 'TX1001'],
            "tx.createThemeOverride(theme, { text: { body: [{ size: '1rem' }, { size: '2rem', lineHeight: '2.5rem' }] } })"
        ),
        {
            file: file('theme_text_pair_structured'),
            codes: ['TX1001'],
            source: `${prelude}const heroTokens = tx.defineTokens({ text: { hero: tx.token() } })
// @ts-expect-error TX1001
export const out = tx.createTheme(heroTokens, { text: { hero: [{ size: '1rem', lineHeight: '1.5rem' }, '2rem'] } }, { root: false })
`,
        },
        rejection(
            'override_unknown_key',
            ['TX1253'],
            "tx.createThemeOverride(theme, { color: { nope: '#000000' } })"
        ),
        {
            ...typed(file('unknown_mode'), [], prelude, "theme.attrs('dim')"),
            typesOnly:
                'attrs() takes a run-time value: the residual throws TX1261 for an unknown mode, so the build has nothing to report',
        },
        buildOnly(
            'override_build_static',
            ['TX1261'],
            "tx.createThemeOverride(theme, { breakpoint: { tablet: '50rem' } })",
            'an override is a deep partial of the family values: a build-static leaf there types as its scalar, and only the compiler knows overrides cannot change it'
        ),
    ],
}
