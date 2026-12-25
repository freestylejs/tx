/**
 * The token entry of the typegen fixtures: one root family with 30 colors (a palette with number keys, a
 * derived token and a native default among them), a text size with its line height, a shadow, a breakpoint and an
 * animation. `record_fixtures.test.ts` runs it through the frontend, the compiler's theme pass and the real host; the
 * token forms and the editor gate read the recordings.
 */
const FACADE = "import { tx } from '@tailwind-x/core'\n"

const NAMED = [
    'canvas',
    'surface',
    'panel',
    'edge',
    'ink',
    'muted',
    'accent',
    'onAccent',
    'danger',
    'success',
    'warning',
    'info',
    'focus',
    'overlay',
    'link',
    'highlight',
] as const

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const

/** Every color token's path below `color`, as the contract writes it. */
export const COLOR_PATHS: readonly string[] = [
    ...NAMED,
    ...STEPS.map((step) => `palette.brand.${step}`),
    'neutral.subtle',
    'neutral.strong',
    'neutral.inverse',
]

const value = (index: number) =>
    `['oklch(0.${50 + index} 0.1 260)', 'oklch(0.${20 + index} 0.1 260)']`

export const TOKEN_SOURCES: Readonly<Record<string, string>> = {
    'src/tokens.ts': `${FACADE}export const tokens = tx.defineTokens({
  color: {
${NAMED.map((name) => `    ${name}: tx.token(),`).join('\n')}
    palette: { brand: { ${STEPS.map((step) => `${step}: tx.token()`).join(', ')} } },
    neutral: { subtle: tx.token(), strong: tx.token(), inverse: tx.token() },
  },
  text: { body: tx.token() },
  shadow: { card: tx.token() },
  breakpoint: { tablet: tx.token() },
  animate: { wiggle: tx.token() },
})
`,
    'src/theme.ts': `${FACADE}import { tokens } from './tokens.ts'
export const theme = tx.createTheme(
  tokens,
  (t) => ({
    color: {
${NAMED.map((name, index) =>
    name === 'link'
        ? '      link: t.color.accent,'
        : name === 'muted'
          ? "      muted: [t.native.color('zinc-500'), t.native.color('zinc-400')],"
          : `      ${name}: ${value(index)},`
).join('\n')}
      palette: { brand: { ${STEPS.map((step, index) => `${step}: 'oklch(0.${30 + index * 5} 0.2 260)'`).join(', ')} } },
      neutral: { subtle: '#f4f4f5', strong: '#18181b', inverse: ['#ffffff', '#000000'] },
    },
    text: { body: { size: '1rem', lineHeight: '1.5rem' } },
    shadow: { card: tx.css.shadow(['0 1px 3px rgb(0 0 0 / 0.08)', '0 1px 2px rgb(0 0 0 / 0.04)']) },
    breakpoint: { tablet: '48rem' },
    animate: {
      wiggle: tx.css.animation({ value: 'wiggle 1s ease-in-out infinite', keyframes: { '0%, 100%': { transform: 'rotate(-3deg)' }, '50%': { transform: 'rotate(3deg)' } } }),
    },
  }),
  { defaultMode: 'light' }
)
`,
}
