/**
 * I1 includes a missed add when an entry next runs: configured source supersets and native templates need no literal
 * import. A retained negative resolution must also be refreshed when that fresh admission reveals a new module.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'
import {
    diagnosticsOf,
    EDGES,
    generatedTypes,
    oneShot,
} from './theme_harness.ts'

const producer = `import { tx } from '@tailwind-x/core'
export const s = tx.style({ padding: 'p-8' })
`

describe.each(EDGES)('unreported admission changes on %s', (edge) => {
    for (const mode of ['configured', 'native', 'unresolved'] as const)
        test(`${mode}: a later reported edit finds the missed add`, async () => {
            const initial =
                mode === 'unresolved'
                    ? "import { s } from './added.js'\nexport const label = 'first'\n"
                    : "export const label = 'first'\n"
            const root = edgeProject(edge, {
                'tx.config.ts':
                    "export default { entries: { app: { css: './styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n",
                'styles.css':
                    '@import "tailwindcss";\n' +
                    (mode === 'native' ? '@source "./more";\n' : ''),
                'src/use.ts': initial,
                'more/empty/.keep': '',
            })
            const use = path.join(root, 'src/use.ts')
            const added = path.join(
                root,
                mode === 'native' ? 'more/empty/page.html' : 'src/added.ts'
            )
            const session = await Session.start({
                root,
                store: 'bypass',
                css: 'served',
            })
            try {
                await session.commit(await session.build())
                fs.writeFileSync(use, initial + 'export const n = 1\n')
                await session.apply([{ file: use, kind: 'change' }])
                fs.writeFileSync(
                    added,
                    mode === 'native'
                        ? '<div class="underline"></div>\n'
                        : producer
                )
                fs.writeFileSync(
                    use,
                    mode === 'unresolved'
                        ? "import { tx } from '@tailwind-x/core'\nimport { s } from './added.js'\nexport const box = tx.className(s)\n"
                        : initial + 'export const n = 2\n'
                )
                const revision = await session.apply([
                    { file: use, kind: 'change' },
                ])
                const entry = [...revision.entries.values()][0]!
                if (mode === 'native')
                    assert.ok(
                        session.css().includes('.underline'),
                        'the new native template contributes CSS'
                    )
                else
                    assert.ok(
                        entry.modules.has(added),
                        'a new configured source is admitted without an add event'
                    )
                await session.renderTypes()
                const modules = mode === 'native' ? [use] : [use, added]
                const actual = {
                    diagnostics: diagnosticsOf(revision.diagnostics),
                    css: Object.fromEntries(
                        [...revision.entries.keys()].map((id) => [
                            id,
                            session.css(id),
                        ])
                    ),
                    residuals: modules.map(
                        (file) =>
                            session.transform(
                                file,
                                fs.readFileSync(file, 'utf8')
                            )?.code
                    ),
                    types: generatedTypes(root),
                }
                const expected = await oneShot(root, modules)
                assert.deepEqual(actual.diagnostics, expected.diagnostics)
                assert.deepEqual(actual.css, expected.css)
                assert.deepEqual(actual.residuals, expected.residuals)
                assert.deepEqual(actual.types, expected.types)
            } finally {
                await session.dispose()
            }
        }, 180_000)
})
