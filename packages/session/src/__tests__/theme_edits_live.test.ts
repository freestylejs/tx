/**
 * Live tier: token edits through the real session on the Tailwind edges (I1 for tokens). A token value
 * edit sends new values only: no state load and no Level 2. A token added or removed changes the projection's Tailwind
 * half, so the state reloads with it in the live child. A user `@theme` variable a token also declares is TX1257 at
 * its line. After every edit and its undo, the revision the edit committed (its CSS, residuals, `.tx/` types and
 * diagnostics) equals a fresh session's in a copy of the project (`theme_harness.ts`).
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { EDGES, EditedProject, ran } from './theme_harness.ts'

const MODULES = ['src/tokens.ts', 'src/theme.ts', 'src/card.ts']

const tokens = (extra = '') => `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({
    color: { brand: tx.token(), accent: tx.token()${extra} },
})
`

const theme = (
    brand: string,
    extra = ''
) => `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const appTheme = tx.createTheme(tokens, {
    color: { brand: '${brand}', accent: ['#111111', '#eeeeee']${extra} },
})
`

const card = (extra = '') => `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const card = tx.style({
    backgroundColor: tokens.color.brand,
    color: tokens.color.accent,${extra}
})

export const props = tx.props(card)
`

const STYLES = '@import "tailwindcss";\n'

function projectOn(edge: Edge): string {
    return edgeProject(edge, {
        'tx.config.ts': `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'],
        output: './dist/app.css',
      },
    },
}
`,
        'src/styles.css': STYLES,
        'src/tokens.ts': tokens(),
        'src/theme.ts': theme('#123456'),
        'src/card.ts': card(),
    })
}

for (const edge of EDGES)
    describe(`token edits on Tailwind ${edge}`, { timeout: 240_000 }, () => {
        test('value, add, remove, a user @theme duplicate and the undo of each: incremental equals one-shot', async () => {
            const project = await EditedProject.start(projectOn(edge), MODULES)
            try {
                const css = project.css()
                assert.match(css, /--tx-[\w-]*color-brand: #123456/u)
                assert.match(css, /\.bg-brand\s*\{/u)
                const first = await project.same('first build')
                assert.match(
                    first.residuals![2]!,
                    /props = \(\{"className":"bg-brand text-accent"\}\)/u
                )

                // A value edit: new values only, no load and no Level 2.
                const value = await project.edit({
                    'src/theme.ts': theme('#abcdef'),
                })
                assert.ok(value !== null)
                assert.ok(ran(value, ': theme values'), 'values are sent')
                assert.ok(!ran(value, ': load state'), 'no state load')
                assert.ok(!ran(value, ': knowledge'), 'no Level 2')
                assert.match(project.css(), /--tx-[\w-]*color-brand: #abcdef/u)
                assert.doesNotMatch(project.css(), /#123456/u)
                await project.same('value edit')

                // A token added (contract, value and use): the Tailwind half changes, the state reloads.
                const added = await project.edit({
                    'src/tokens.ts': tokens(', muted: tx.token()'),
                    'src/theme.ts': theme('#abcdef', ", muted: '#777777'"),
                    'src/card.ts': card(
                        '\n    borderColor: tokens.color.muted,'
                    ),
                })
                assert.ok(added !== null)
                assert.ok(ran(added, ': load state'), 'the state reloads')
                assert.ok(ran(added, ': knowledge'), 'Level 2 runs')
                assert.match(project.css(), /\.border-muted\s*\{/u)
                await project.same('token added')

                // The token removed again: its class leaves the CSS.
                const removed = await project.edit({
                    'src/card.ts': card(),
                    'src/theme.ts': theme('#abcdef'),
                    'src/tokens.ts': tokens(),
                })
                assert.ok(removed !== null)
                assert.ok(ran(removed, ': load state'), 'the state reloads')
                assert.doesNotMatch(project.css(), /border-muted/u)
                await project.same('token removed')

                // A user @theme variable a token also declares: the apply rejects with TX1257 and the committed revision
                // stays; then fixed.
                const committed = project.session.current
                const rejected = await project.edit({
                    'src/styles.css': `${STYLES}@theme {\n  --color-brand: red;\n}\n`,
                })
                assert.equal(rejected, null, 'the apply is rejected')
                assert.deepEqual(
                    project.reported.map((d) => d.code),
                    ['TX1257'],
                    'the apply reports TX1257'
                )
                assert.equal(
                    project.session.current,
                    committed,
                    'the committed revision stays'
                )
                const duplicate = await project.same('user @theme duplicate')
                assert.deepEqual(
                    duplicate.diagnostics.map(([code]) => code),
                    ['TX1257']
                )

                // Undo everything: the first build's bytes.
                await project.edit({ 'src/styles.css': STYLES })
                await project.edit({ 'src/theme.ts': theme('#123456') })
                assert.equal(project.css(), css, 'undo restores the first CSS')
                await project.same('undo')
            } finally {
                await project.dispose()
            }
        })
    })
