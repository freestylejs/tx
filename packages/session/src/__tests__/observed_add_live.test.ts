/**
 * A missed add is observable when an edited module imports it. Retained admission must then be checked against the
 * configured and native source listings; reading a dependency alone never admits a file outside either listing.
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
const consumer = (specifier: string) => `import { tx } from '@tailwind-x/core'
import { s } from '${specifier}'
export const box = tx.className(s)
`

describe.each(EDGES)('observed missed adds on %s', (edge) => {
    for (const admission of ['configured', 'native', 'outside'] as const)
        test(`${admission}: a new import refreshes admission without widening it`, async () => {
            const folder = admission === 'configured' ? 'src' : 'more'
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { entries: { app: { css: './styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
                'styles.css':
                    '@import "tailwindcss";\n' +
                    (admission === 'native' ? '@source "./more";\n' : ''),
                'src/use.ts': "export const box = 'initial'\n",
                'more/existing.ts': 'export const existing = 1\n',
            })
            const use = path.join(root, 'src/use.ts')
            const added = path.join(root, folder, 'added.ts')
            const session = await Session.start({
                root,
                store: 'bypass',
                css: 'served',
            })
            try {
                await session.commit(await session.build())
                // Retain a listing on an ordinary edit before the add event is missed.
                fs.writeFileSync(use, "export const box = 'edited'\n")
                await session.apply([{ file: use, kind: 'change' }])
                fs.writeFileSync(added, producer)
                fs.writeFileSync(
                    use,
                    consumer(
                        folder === 'src' ? './added.js' : '../more/added.js'
                    )
                )
                const revision = await session.apply([
                    { file: use, kind: 'change' },
                ])
                const entry = [...revision.entries.values()][0]!
                assert.equal(
                    entry.modules.has(added),
                    admission !== 'outside',
                    'a discovered target is compiled exactly when the fresh listing selects it'
                )
                await session.renderTypes()
                const actual = {
                    diagnostics: diagnosticsOf(revision.diagnostics),
                    css: Object.fromEntries(
                        [...revision.entries.keys()].map((id) => [
                            id,
                            session.css(id),
                        ])
                    ),
                    residuals: [use, added].map(
                        (file) =>
                            session.transform(
                                file,
                                fs.readFileSync(file, 'utf8')
                            )?.code
                    ),
                    types: generatedTypes(root),
                }
                const expected = await oneShot(root, [use, added])
                assert.deepEqual(actual.diagnostics, expected.diagnostics)
                assert.deepEqual(actual.css, expected.css)
                assert.deepEqual(actual.residuals, expected.residuals)
                assert.deepEqual(actual.types, expected.types)
                // Repeated edits keep the recovered admission and still read only the edited text.
                fs.writeFileSync(
                    use,
                    consumer(
                        folder === 'src' ? './added.js' : '../more/added.js'
                    ) + 'export const n = 2\n'
                )
                const steady = await session.apply([
                    { file: use, kind: 'change' },
                ])
                const notes = steady.stages.find((stage) =>
                    stage.stage.endsWith(': analyze')
                )?.notes
                assert.equal(notes?.read, 1)
            } finally {
                await session.dispose()
            }
        }, 180_000)
})
