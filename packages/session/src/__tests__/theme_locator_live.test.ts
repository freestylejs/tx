/**
 * Live tier: an entry's `theme` locator (configuration reference, entry fields) through the real session and children
 * on the Tailwind edges. Two design modules give complete families for distinct Token Contracts; without a locator
 * that is TX1260, with `theme: "./src/app-theme.ts#app"` the app family is the root (its default mode on `:root`) and
 * the other family supplies its contract's values. A locator that names no Theme Family of its entry is TX0001 at the
 * `theme` key of that entry in `tx.config.ts`.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import type { TxDiagnostic } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const APP_THEME = `import { tx } from '@tailwind-x/core'
export const tokens = tx.defineTokens({ color: { surface: tx.token() } })
export const app = tx.createTheme(tokens, { color: { surface: '#ffffff' } }, { defaultMode: 'light' })
`

const BRAND_THEME = `import { tx } from '@tailwind-x/core'
export const tokens = tx.defineTokens({ color: { accent: tx.token() } })
export const brand = tx.createTheme(tokens, { color: { accent: '#00ff00' } }, { defaultMode: 'dark' })
`

const CARD = `import { tx } from '@tailwind-x/core'
import { tokens as app } from './app-theme.js'
import { tokens as brand } from './brand-theme.js'
const card = tx.style({ backgroundColor: app.color.surface, color: brand.color.accent })
export const cardClass = tx.className(card)
`

const single = (theme: string) => `export default {
  entries: {
    app: {
      css: './src/app.css',
      include: ['./src/**/*.ts'],
      output: './dist/app.css',${theme}
    },
  },
}
`

const located = (root: string, diagnostics: readonly TxDiagnostic[]) =>
    diagnostics.map(
        (diagnostic) =>
            `${diagnostic.code} ${path.relative(root, diagnostic.location!.file)}:${diagnostic.location!.line}:${diagnostic.location!.column}`
    )

async function build(
    edge: Edge,
    files: Readonly<Record<string, string>>
): Promise<{
    codes: string[]
    css: string
    diagnostics: readonly TxDiagnostic[]
}> {
    const root = edgeProject(edge, {
        'src/app.css': '@import "tailwindcss";\n',
        'src/app-theme.ts': APP_THEME,
        'src/brand-theme.ts': BRAND_THEME,
        'src/card.ts': CARD,
        ...files,
    })
    const session = await Session.start({ root })
    try {
        const revision = await session.build()
        return {
            codes: located(root, revision.diagnostics),
            css: revision.entries.get('app')!.css,
            diagnostics: revision.diagnostics,
        }
    } finally {
        await session.dispose()
    }
}

for (const edge of EDGES)
    describe(`the theme locator on Tailwind ${edge}`, () => {
        test('two complete root families: TX1260 without a locator; the locator elects its family, and the other supplies its contract', async () => {
            const without = await build(edge, { 'tx.config.ts': single('') })
            assert.deepEqual(without.codes, ['TX1260 src/brand-theme.ts:3:22'])

            const chosen = await build(edge, {
                'tx.config.ts': single(`\n  theme: './src/app-theme.ts#app',`),
            })
            assert.deepEqual(chosen.codes, [])
            assert.match(
                chosen.css,
                /:root, \[data-tx-mode="light"\] \{\s*color-scheme: light;/u
            )
            assert.match(chosen.css, /#00ff00/u)
            assert.match(chosen.css, /#ffffff/u)

            const other = await build(edge, {
                'tx.config.ts': single(
                    `\n  theme: './src/brand-theme.ts#brand',`
                ),
            })
            assert.deepEqual(other.codes, [])
            assert.match(
                other.css,
                /:root, \[data-tx-mode="dark"\] \{\s*color-scheme: dark;/u
            )
        }, 240_000)

        test("a locator that names no Theme Family of its entry is TX0001 at that entry's theme key", async () => {
            const config = `export default {
  defaultEntry: 'app',
  entries: {
    admin: { css: './src/admin.css', include: ['./src/admin/**/*.ts'], output: './dist/admin.css' },
    app: {
      css: './src/app.css',
      include: ['./src/*.ts'],
      output: './dist/app.css',
      theme: './src/app-theme.ts#tokens',
    },
  },
}
`
            const { codes, diagnostics } = await build(edge, {
                'tx.config.ts': config,
                'src/admin.css': '@import "tailwindcss";\n',
                'src/admin/panel.ts': `import { tx } from '@tailwind-x/core/entries/admin'\nconst panel = tx.style({ display: 'flex' })\nexport const panelClass = tx.className(panel)\n`,
            })
            assert.deepEqual(codes, [
                'TX1260 src/brand-theme.ts:3:22',
                'TX0001 tx.config.ts:9:7',
            ])
            assert.match(
                diagnostics.at(-1)!.message,
                /"tokens" of src\/app-theme\.ts is not a Theme Family of entry app/u
            )
        }, 180_000)
    })
