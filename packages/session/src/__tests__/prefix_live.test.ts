/**
 * Live tier: a theme prefix through `Session` on the Tailwind edges. A style writes Tailwind's own spelling
 * (`tw:p-4`); it builds, folds to that class, and the CSS has its rule.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { describe, test } from 'vitest'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { Session } from '../session.ts'

const BOX = `import { tx } from '@tailwind-x/core'

const box = tx.style({ padding: 'tw:p-4', color: 'tw:text-red-500' })
export const out = tx.className(box)
`

for (const edge of ['4.0.0', '4.3.5'] as const satisfies readonly Edge[])
    describe(`theme prefix through the session on Tailwind ${edge}`, () => {
        test('tx.style({ padding: "tw:p-4" }) builds and folds', async () => {
            const root = edgeProject(edge, {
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
                'src/styles.css': '@import "tailwindcss" prefix(tw);\n',
                'src/box.ts': BOX,
            })
            const session = await Session.start({ root, css: 'served' })
            try {
                const revision = await session.build()
                assert.deepEqual(revision.diagnostics, [])
                await session.commit(revision)
                assert.ok(session.css().includes('.tw\\:p-4'))
                assert.ok(session.css().includes('.tw\\:text-red-500'))
                const residual = session.transform(
                    path.join(root, 'src/box.ts'),
                    BOX
                )
                assert.match(
                    residual?.code ?? '',
                    /out = "tw:p-4 tw:text-red-500"/u
                )
            } finally {
                await session.dispose()
            }
        }, 180_000)
    })
