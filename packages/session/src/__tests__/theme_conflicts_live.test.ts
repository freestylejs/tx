/**
 * Live tier: the theme conflicts through the real session on the Tailwind edges, each with a project that
 * triggers it and one that must not. TX1257: a user `@theme` variable a token also declares (here in an imported
 * stylesheet, at its line and column); none for a token that replaces a Tailwind default. TX1268 (informational): a
 * project `@custom-variant dark` with a projection, whose mode condition replaces it; none without a projection and
 * none without the custom variant. TX1407 (covered at the child, `theme_load_live`) fires on none of these projects.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { TX_DIAGNOSTIC_CATALOG } from '@tailwind-x/model'
import { edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { type Revision, Session } from '../session.ts'
import { EDGES } from './theme_harness.ts'

const CONFIG = `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'],
        output: './dist/app.css',
      },
    },
}
`

const TOKENS = `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({
    color: { brand: tx.token() },
    breakpoint: { md: tx.token({ override: 'tailwind-default' }) },
})

export const appTheme = tx.createTheme(tokens, { color: { brand: ['#123456', '#abcdef'] }, breakpoint: { md: '50rem' } })
`

const CARD = `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

const card = tx.style({ backgroundColor: tokens.color.brand, $md: { display: 'flex' } })
export const cardClass = tx.className(card)
`

const PLAIN = `import { tx } from '@tailwind-x/core'

const card = tx.style({ backgroundColor: 'bg-sky-500', $dark: { opacity: 'opacity-50' } })
export const cardClass = tx.className(card)
`

const DARK = '@custom-variant dark (&:where(.dark, .dark *));\n'

async function buildOf(
    edge: (typeof EDGES)[number],
    files: Readonly<Record<string, string>>
) {
    const root = edgeProject(edge, {
        'package.json': '{ "name": "@acme/web", "version": "1.0.0" }\n',
        'tx.config.ts': CONFIG,
        ...files,
    })
    const session = await Session.start({ root, store: 'bypass' })
    try {
        return { root, revision: await session.build() }
    } finally {
        await session.dispose()
    }
}

const codes = (revision: Revision) => revision.diagnostics.map((d) => d.code)

/** TX1407 must not fire on a project without project utilities that read theme namespaces. */
function noTx1407(revision: Revision, label: string) {
    assert.ok(
        !codes(revision).includes('TX1407'),
        `${label}: ${codes(revision).join(', ')}`
    )
}

for (const edge of EDGES)
    describe(
        `theme conflicts on Tailwind ${edge}`,
        { timeout: 240_000 },
        () => {
            test('TX1257: a user @theme variable a token also declares, at its file, line and column', async () => {
                const { root, revision } = await buildOf(edge, {
                    'src/styles.css':
                        '@import "tailwindcss";\n@import "./brand.css";\n',
                    'src/brand.css':
                        '/* brand */\n@theme {\n  --color-sky: #0ea5e9;\n    --color-brand: red;\n}\n',
                    'src/tokens.ts': TOKENS,
                    'src/card.ts': CARD,
                })
                noTx1407(revision, 'TX1257 project')
                assert.deepEqual(
                    revision.diagnostics.map((d) => [
                        d.code,
                        d.location,
                        d.message,
                        d.details,
                    ]),
                    [
                        [
                            'TX1257',
                            {
                                file: path.join(root, 'src/brand.css'),
                                line: 4,
                                column: 5,
                            },
                            "--color-brand is declared by your CSS @theme and by a token of tx.defineTokens(): the token's value would replace yours without a word.",
                            { variable: '--color-brand' },
                        ],
                    ]
                )
                assert.equal(
                    TX_DIAGNOSTIC_CATALOG.TX1257.title,
                    'Duplicate token authority'
                )
            })

            test('no TX1257 for a token that replaces a Tailwind default, nor for a user variable no token declares', async () => {
                const { revision } = await buildOf(edge, {
                    'src/styles.css':
                        '@import "tailwindcss";\n@theme {\n  --color-sky: #0ea5e9;\n}\n',
                    'src/tokens.ts': TOKENS,
                    'src/card.ts': CARD,
                })
                noTx1407(revision, 'tailwind-default project')
                assert.deepEqual(codes(revision), [])
                const css = [...revision.entries.values()][0]!.css
                // The token's value replaces Tailwind's md (4.3.5 emits no unused theme variable, so read the media query).
                assert.match(css, /@media \(width >= 50rem\)/u)
                assert.doesNotMatch(css, /@media \(width >= 48rem\)/u)
            })

            test('TX1268: a project @custom-variant dark with a projection, at its line; informational', async () => {
                const { root, revision } = await buildOf(edge, {
                    'src/styles.css': `@import "tailwindcss";\n\n${DARK}`,
                    'src/tokens.ts': TOKENS,
                    'src/card.ts': CARD,
                })
                noTx1407(revision, 'TX1268 project')
                assert.deepEqual(
                    revision.diagnostics.map((d) => [
                        d.code,
                        d.location,
                        d.message,
                        d.suggestedResolution,
                    ]),
                    [
                        [
                            'TX1268',
                            {
                                file: path.join(root, 'src/styles.css'),
                                line: 3,
                                column: 1,
                            },
                            "@custom-variant dark is replaced by the root theme's mode condition: dark: follows data-tx-mode.",
                            'Remove @custom-variant dark from the CSS and choose the mode with appTheme.attrs("dark" | "light" | "system").',
                        ],
                    ]
                )
                assert.equal(
                    TX_DIAGNOSTIC_CATALOG.TX1268.title,
                    'User dark variant replaced by the theme mode condition'
                )
                // Informational: the revision has CSS, and dark: follows data-tx-mode.
                const css = [...revision.entries.values()][0]!.css
                assert.match(css, /data-tx-mode/u)
            })

            test('no TX1268 without a projection, nor without the custom variant', async () => {
                const tokenless = await buildOf(edge, {
                    'src/styles.css': `@import "tailwindcss";\n${DARK}`,
                    'src/card.ts': PLAIN,
                })
                noTx1407(tokenless.revision, 'tokenless project')
                assert.deepEqual(codes(tokenless.revision), [])
                assert.match(
                    [...tokenless.revision.entries.values()][0]!.css,
                    /\.dark/u
                )

                const themed = await buildOf(edge, {
                    'src/styles.css': '@import "tailwindcss";\n',
                    'src/tokens.ts': TOKENS,
                    'src/card.ts': CARD,
                })
                noTx1407(themed.revision, 'themed project')
                assert.deepEqual(codes(themed.revision), [])
            })
        }
    )
