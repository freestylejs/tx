/**
 * The theme projection (tokens-and-themes guide "Generated projection", "Theme application"): real sources
 * through the frontend and the compiler's `ThemePass`. The mode rules, override selectors and the dark variant are
 * checked rule for rule; the backing variables are scoped by package and entry.
 */
import assert from 'node:assert/strict'
import type { ThemeMode } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { overrideId } from '../themes/names.ts'
import { execute } from './support/execute.ts'
import { compileSources } from './support/sources.ts'

const FACADE = `import { tx } from '@tailwind-x/core'\n`
const TOKENS = `${FACADE}export const tokens = tx.defineTokens({ color: { canvas: tx.token(), edge: tx.token() } })\n`

function project(mode: ThemeMode, withOverride: boolean) {
    const theme = [
        FACADE,
        `import { tokens } from './tokens.ts'\n`,
        `export const theme = tx.createTheme(tokens, { color: { canvas: ['#ffffff', '#000000'], edge: '#888888' } }, { defaultMode: '${mode}' })\n`,
        withOverride
            ? `export const brand = tx.createThemeOverride(theme, { color: { canvas: ['#eeeeee', '#111111'], edge: '#999999' } })\n`
            : '',
    ].join('')
    return compileSources({ 'tokens.ts': TOKENS, 'theme.ts': theme }, {})
}

const CANVAS = '--tx-app-color-canvas'
const EDGE = '--tx-app-color-edge'
const SCHEME = { light: 'light', dark: 'dark', system: 'light dark' } as const
const MODES = ['light', 'dark', 'system'] as const

describe('mode rules', () => {
    test('the values half is :root shared with the default mode, its media branch for system, then each other mode', () => {
        for (const mode of MODES) {
            const { theme, allCodes } = project(mode, false)
            assert.deepEqual(allCodes, [], mode)
            const defaultCanvas = mode === 'dark' ? '#000000' : '#ffffff'
            const root = `:root, [data-tx-mode="${mode}"]`
            const rules = [
                `${root} {\n  color-scheme: ${SCHEME[mode]};\n  ${EDGE}: #888888;\n  ${CANVAS}: ${defaultCanvas};\n}`,
                ...(mode === 'system'
                    ? [
                          `@media (prefers-color-scheme: dark) {\n  ${root} {\n    ${CANVAS}: #000000;\n  }\n}`,
                      ]
                    : []),
                ...(mode === 'light'
                    ? []
                    : [
                          `[data-tx-mode="light"] {\n  color-scheme: light;\n  ${EDGE}: #888888;\n  ${CANVAS}: #ffffff;\n}`,
                      ]),
                ...(mode === 'dark'
                    ? []
                    : [
                          `[data-tx-mode="dark"] {\n  color-scheme: dark;\n  ${EDGE}: #888888;\n  ${CANVAS}: #000000;\n}`,
                      ]),
                ...(mode === 'system'
                    ? []
                    : [
                          `[data-tx-mode="system"] {\n  color-scheme: light dark;\n  ${EDGE}: #888888;\n  ${CANVAS}: #ffffff;\n}`,
                          `@media (prefers-color-scheme: dark) {\n  [data-tx-mode="system"] {\n    ${CANVAS}: #000000;\n  }\n}`,
                      ]),
            ]
            assert.equal(theme.values, `${rules.join('\n\n')}\n`, mode)
            assert.equal(theme.defaultMode, mode)
            assert.ok(!theme.values.includes('data-tx-theme='), mode)
        }
    })

    test('the tailwind half: the header, the value-free bridge and the dark variant; tokens by namespace then name', () => {
        const { theme } = project('light', false)
        assert.ok(
            theme.tailwind.startsWith(
                [
                    '/* tailwind-x generated theme projection; do not edit */',
                    '',
                    '@theme inline {',
                    `  --color-canvas: var(${CANVAS});`,
                    `  --color-edge: var(${EDGE});`,
                    '}',
                    '',
                    '@custom-variant dark {',
                ].join('\n')
            ),
            theme.tailwind
        )
        // The bridge carries no value: a value edit leaves the tailwind half byte for byte.
        assert.ok(!theme.tailwind.includes('#'))
        assert.deepEqual(theme.tokens, [
            {
                contract: 'tokens.ts#tokens',
                group: 'color',
                path: 'canvas',
                namespace: '--color',
                name: 'canvas',
                exposure: 'runtime',
            },
            {
                contract: 'tokens.ts#tokens',
                group: 'color',
                path: 'edge',
                namespace: '--color',
                name: 'edge',
                exposure: 'runtime',
            },
        ])
    })

    test('a value edit changes the values half only', () => {
        const before = project('system', false).theme
        const after = compileSources(
            {
                'tokens.ts': TOKENS,
                'theme.ts': `${FACADE}import { tokens } from './tokens.ts'\nexport const theme = tx.createTheme(tokens, { color: { canvas: ['#fafafa', '#000000'], edge: '#888888' } })\n`,
            },
            {}
        ).theme
        assert.equal(after.tailwind, before.tailwind)
        assert.notEqual(after.values, before.values)
    })
})

describe('the dark variant', () => {
    test('it applies to dark, to system under a dark preference, and to the unmoded default', () => {
        const island = (outer: string, inner: string) =>
            `[data-tx-mode="${outer}"] [data-tx-mode="${inner}"], [data-tx-mode="${outer}"] [data-tx-mode="${inner}"] *`
        const darkBranch = `  &:where([data-tx-mode="dark"], [data-tx-mode="dark"] *):not(:where(${island('dark', 'light')}, ${island('dark', 'system')})) { @slot; }`
        const systemBranch = `    &:where([data-tx-mode="system"], [data-tx-mode="system"] *):not(:where(${island('system', 'light')}, ${island('system', 'dark')})) { @slot; }`
        const unmoded =
            '&:not(:where([data-tx-mode], [data-tx-mode] *)) { @slot; }'
        const expected: Record<ThemeMode, string[]> = {
            light: [
                '@custom-variant dark {',
                darkBranch,
                '  @media (prefers-color-scheme: dark) {',
                systemBranch,
                '  }',
                '}',
            ],
            system: [
                '@custom-variant dark {',
                darkBranch,
                '  @media (prefers-color-scheme: dark) {',
                systemBranch,
                `    ${unmoded}`,
                '  }',
                '}',
            ],
            dark: [
                '@custom-variant dark {',
                darkBranch,
                '  @media (prefers-color-scheme: dark) {',
                systemBranch,
                '  }',
                `  ${unmoded}`,
                '}',
            ],
        }
        for (const mode of MODES)
            assert.ok(
                project(mode, false).theme.tailwind.includes(
                    `\n\n${expected[mode].join('\n')}\n`
                ),
                mode
            )
    })
})

describe('overrides', () => {
    test('with an override every mode rule sets its two toggles, and the override picks each moded value through them', () => {
        const id = overrideId('theme.ts#brand')
        assert.match(id, /^txo_[0-9a-f]{10}$/u)
        const marker = `[data-tx-theme-override="${id}"]`
        const LIGHT = '--tx-app--light'
        const DARK = '--tx-app--dark'
        const toggles = (mode: 'light' | 'dark', indent = '  ') =>
            mode === 'light'
                ? `${indent}${LIGHT}: ;\n${indent}${DARK}: initial;`
                : `${indent}${LIGHT}: initial;\n${indent}${DARK}: ;`
        for (const mode of MODES) {
            const { theme, allCodes } = project(mode, true)
            assert.deepEqual(allCodes, [], mode)
            const defaultCanvas = mode === 'dark' ? '#000000' : '#ffffff'
            const root = `:root, [data-tx-mode="${mode}"]`
            const rules = [
                `${root} {\n  color-scheme: ${SCHEME[mode]};\n  ${EDGE}: #888888;\n  ${CANVAS}: ${defaultCanvas};\n${toggles(mode === 'dark' ? 'dark' : 'light')}\n}`,
                ...(mode === 'system'
                    ? [
                          `@media (prefers-color-scheme: dark) {\n  ${root} {\n    ${CANVAS}: #000000;\n${toggles('dark', '    ')}\n  }\n}`,
                      ]
                    : []),
                ...(mode === 'light'
                    ? []
                    : [
                          `[data-tx-mode="light"] {\n  color-scheme: light;\n  ${EDGE}: #888888;\n  ${CANVAS}: #ffffff;\n${toggles('light')}\n}`,
                      ]),
                ...(mode === 'dark'
                    ? []
                    : [
                          `[data-tx-mode="dark"] {\n  color-scheme: dark;\n  ${EDGE}: #888888;\n  ${CANVAS}: #000000;\n${toggles('dark')}\n}`,
                      ]),
                ...(mode === 'system'
                    ? []
                    : [
                          `[data-tx-mode="system"] {\n  color-scheme: light dark;\n  ${EDGE}: #888888;\n  ${CANVAS}: #ffffff;\n${toggles('light')}\n}`,
                          `@media (prefers-color-scheme: dark) {\n  [data-tx-mode="system"] {\n    ${CANVAS}: #000000;\n${toggles('dark', '    ')}\n  }\n}`,
                      ]),
                [
                    `${marker} {`,
                    `  ${EDGE}: #999999;`,
                    `  ${CANVAS}--light: var(${LIGHT}) #eeeeee;`,
                    `  ${CANVAS}--dark: var(${DARK}) #111111;`,
                    `  ${CANVAS}: var(${CANVAS}--dark, var(${CANVAS}--light));`,
                    '}',
                ].join('\n'),
            ]
            assert.equal(theme.values, `${rules.join('\n\n')}\n`, mode)
        }
    })

    test('the residuals: a contract is {}, a family and an override are the runtime theme, executed', () => {
        const compiled = project('dark', true)
        // The facade import is deleted whole; the contract is an empty object.
        assert.equal(compiled.out('tokens.ts'), '\nexport const tokens = {}\n')
        const theme = compiled.out('theme.ts')
        assert.match(
            theme,
            /export const theme = \/\* @__PURE__ \*\/ __txTheme\.themeFamily\("dark"\)/u
        )
        assert.match(
            theme,
            /import \* as __txTheme from "@tailwind-x\/runtime\/theme";/u
        )
        assert.doesNotMatch(theme, /tx\./u)
        const exports = execute(theme.replace(/^import \{ tokens \}.*$/mu, ''))
        const family = exports.theme as {
            attrs(mode?: string): unknown
            defaultMode: string
        }
        assert.deepEqual(family.attrs(), { 'data-tx-mode': 'dark' })
        assert.deepEqual(family.attrs('system'), { 'data-tx-mode': 'system' })
        assert.throws(() => family.attrs('dim'), /TX1261/u)
        assert.deepEqual((exports.brand as { attrs(): unknown }).attrs(), {
            'data-tx-theme-override': overrideId('theme.ts#brand'),
        })
    })
})

describe('build-static and resource tokens', () => {
    test('the guide: palettes by number, a derived token, a default replaced on purpose, a plain @theme breakpoint', () => {
        const { theme, allCodes } = compileSources(
            {
                'tokens.ts': `${FACADE}export const tokens = tx.defineTokens({
  color: { palette: { brand: { 500: tx.token() } }, accent: tx.token() },
  spacing: { controlX: tx.token() },
  breakpoint: { md: tx.token({ override: "tailwind-default" }) },
})
`,
                'theme.ts': `${FACADE}import { tokens } from './tokens.ts'
export const appTheme = tx.createTheme(tokens, (t) => ({
  color: { palette: { brand: { 500: "oklch(0.62 0.21 260)" } }, accent: t.color.palette.brand[500] },
  spacing: { controlX: "1rem" },
  breakpoint: { md: "48rem" },
}))
`,
            },
            {}
        )
        assert.deepEqual(allCodes, [])
        assert.ok(
            theme.tailwind.includes(
                [
                    '@theme inline {',
                    '  --color-accent: var(--tx-app-color-accent);',
                    '  --color-palette-brand-500: var(--tx-app-color-palette-brand-500);',
                    '  --spacing-control-x: var(--tx-app-spacing-control-x);',
                    '}',
                    '',
                    '@theme {',
                    '  --breakpoint-md: 48rem;',
                    '}',
                ].join('\n')
            ),
            theme.tailwind
        )
        assert.ok(
            theme.values.includes(
                '  --tx-app-color-accent: var(--tx-app-color-palette-brand-500);'
            ),
            theme.values
        )
        assert.ok(!theme.values.includes('breakpoint'))
        assert.deepEqual(
            theme.tokens.map((token) => `${token.namespace}-${token.name}`),
            [
                '--breakpoint-md',
                '--color-accent',
                '--color-palette-brand-500',
                '--spacing-control-x',
            ]
        )
    })

    test('an animation resource: --animate-x names compiler keyframes, written in the tailwind half', () => {
        const { theme, allCodes } = compileSources(
            {
                't.ts': `${FACADE}export const tokens = tx.defineTokens({ animate: { wiggle: tx.token() } })
export const theme = tx.createTheme(tokens, {
  animate: { wiggle: tx.css.animation({ value: 'wiggle 1s ease-in-out infinite', keyframes: { '0%, 100%': { transform: 'rotate(-3deg)' }, '50%': { transform: 'rotate(3deg)' } } }) },
})
`,
            },
            {}
        )
        assert.deepEqual(allCodes, [])
        const name =
            /--animate-wiggle: (tx-kf-[0-9a-f]{14}) 1s ease-in-out infinite;/u.exec(
                theme.tailwind
            )?.[1]
        assert.ok(name, theme.tailwind)
        assert.ok(
            theme.tailwind.includes(
                `@keyframes ${name} {\n  0%, 100% {\n    transform: rotate(-3deg);\n  }\n  50% {\n    transform: rotate(3deg);\n  }\n}`
            ),
            theme.tailwind
        )
        assert.ok(!theme.values.includes('animate'))
    })

    test('native references, structured values and text companions', () => {
        const { theme, allCodes } = compileSources(
            {
                't.ts': `${FACADE}export const tokens = tx.defineTokens({
  color: { muted: tx.token() },
  text: { caption: tx.token(), hero: tx.token() },
  font: { sans: tx.token() },
  shadow: { panel: tx.token() },
  ease: { emphasized: tx.token() },
})
export const theme = tx.createTheme(tokens, (t) => ({
  color: { muted: [t.native.color("zinc-200"), t.native.color("red-500")] },
  text: { caption: t.native.text("xs"), hero: { size: "3rem", lineHeight: "1.1" } },
  font: { sans: { family: ["Inter", "ui-sans-serif"] } },
  shadow: { panel: tx.css.shadow(["0 1px 3px rgb(0 0 0 / 0.08)", "0 1px 2px rgb(0 0 0 / 0.04)"]) },
  ease: { emphasized: tx.css.cubicBezier(0.2, 0, 0, 1) },
}))
`,
            },
            {}
        )
        assert.deepEqual(allCodes, [])
        for (const line of [
            '  --text-caption--line-height: var(--tx-app-text-caption-line-height);',
            '  --text-hero--line-height: var(--tx-app-text-hero-line-height);',
        ])
            assert.ok(theme.tailwind.includes(line), line)
        for (const line of [
            '  --tx-app-color-muted: var(--tx-app--native-color-zinc-200);',
            '  --tx-app-color-muted: var(--tx-app--native-color-red-500);',
            '  --tx-app-text-caption: var(--tx-app--native-text-xs);',
            '  --tx-app-text-caption-line-height: var(--tx-app--native-text-xs--line-height);',
            '  --tx-app--native-color-zinc-200: silver;',
            '  --tx-app--native-color-red-500: red;',
            '  --tx-app--native-text-xs: 0.75rem;',
            '  --tx-app--native-text-xs--line-height: calc(1 / 0.75);',
            '  --tx-app-text-hero: 3rem;',
            '  --tx-app-text-hero-line-height: 1.1;',
            '  --tx-app-font-sans: Inter, ui-sans-serif;',
            '  --tx-app-shadow-panel: 0 1px 3px rgb(0 0 0 / 0.08), 0 1px 2px rgb(0 0 0 / 0.04);',
            '  --tx-app-ease-emphasized: cubic-bezier(0.2, 0, 0, 1);',
        ])
            assert.ok(theme.values.includes(line), `${line}\n${theme.values}`)
    })

    test('under a theme prefix, native identity and the bridge stay canonical', () => {
        const { theme } = compileSources(
            {
                't.ts': `${FACADE}export const tokens = tx.defineTokens({ color: { muted: tx.token() } })
export const theme = tx.createTheme(tokens, (t) => ({ color: { muted: t.native.color("zinc-200") } }))
`,
            },
            {},
            { prefix: 'tw' }
        )
        assert.ok(
            theme.values.includes(
                '  --tx-app-color-muted: var(--tx-app--native-color-zinc-200);'
            )
        )
        assert.ok(
            theme.tailwind.includes(
                '  --color-muted: var(--tx-app-color-muted);'
            )
        )
    })

    test('a helper in a module-scope values object leaves no tx in the residual', () => {
        const compiled = compileSources(
            {
                't.ts': `${FACADE}export const tokens = tx.defineTokens({ shadow: { panel: tx.token() } })
const values = { shadow: { panel: tx.css.shadow(["0 1px 2px #0003"]) } }
export const theme = tx.createTheme(tokens, values)
`,
            },
            {}
        )
        assert.deepEqual(compiled.allCodes, [])
        assert.ok(
            compiled.theme.values.includes(
                '  --tx-app-shadow-panel: 0 1px 2px #0003;'
            )
        )
        const out = compiled.out('t.ts')
        assert.doesNotMatch(out, /tx\./u, out)
        assert.match(
            out,
            /const values = \{ shadow: \{ panel: undefined \} \}/u
        )
    })

    test('a build-static token derived from another takes its value, never var()', () => {
        const { theme, allCodes } = compileSources(
            {
                't.ts': `${FACADE}export const tokens = tx.defineTokens({
  breakpoint: { md: tx.token({ override: 'tailwind-default' }), tablet: tx.token() },
  container: { card: tx.token() },
  color: { brand: tx.token() },
})
export const theme = tx.createTheme(tokens, (t) => ({
  breakpoint: { md: '48rem', tablet: t.breakpoint.md },
  container: { card: tx.css.cssValue\`calc(\${t.breakpoint.tablet} - 8rem)\` },
  color: { brand: tx.css.cssValue\`color-mix(in oklab, red \${t.breakpoint.md}, blue)\` },
}))
`,
            },
            {}
        )
        assert.deepEqual(allCodes, [])
        assert.ok(
            theme.tailwind.includes(
                '@theme {\n  --breakpoint-md: 48rem;\n  --breakpoint-tablet: 48rem;\n  --container-card: calc(48rem - 8rem);\n}'
            ),
            theme.tailwind
        )
        // A runtime token reads a build-static one as var() of its theme variable.
        assert.ok(
            theme.values.includes(
                '--tx-app-color-brand: color-mix(in oklab, red var(--breakpoint-md), blue);'
            ),
            theme.values
        )
        assert.ok(
            !theme.tailwind.includes('\u0000') &&
                !theme.values.includes('\u0000')
        )
    })

    test('a tokenless entry has the empty projection', () => {
        const { theme } = compileSources(
            { 'a.ts': `${FACADE}export const a = tx.style({})\n` },
            {}
        )
        assert.deepEqual(theme, {
            tailwind: '',
            values: '',
            tokens: [],
            defaultMode: null,
        })
    })
})
