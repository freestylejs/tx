/**
 * Live tier: `diagnose()` reports a rejected file (session reference G) on both Tailwind edges, a created one
 * included: no committed entry read it yet, and the session finds its owner as a build does. A failed apply keeps the
 * committed revision and lists the file in `rejectedFiles()`; once the fix commits, `diagnose()` is empty.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const badge = (padding: string) =>
    `import { tx } from '@tailwind-x/core'\n\nexport const badge = tx.style({ padding: '${padding}' })\n`

for (const edge of EDGES)
    describe(`diagnose() after a rejected new file on Tailwind ${edge}`, () => {
        test('names the created file until its fix commits', async () => {
            const root = fs.realpathSync(
                edgeProject(edge, {
                    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'] } } }\n`,
                    'src/styles.css': '@import "tailwindcss";\n',
                    'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ margin: 'm-2' })\n`,
                })
            )
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            try {
                await session.start()
                const before = session.current()
                const file = path.join(root, 'src/badge.ts')
                await assert.rejects(
                    session.apply({
                        changes: [
                            {
                                kind: 'create',
                                file,
                                source: badge('p-tx-absent'),
                            },
                        ],
                    }),
                    /TX1202/u
                )
                assert.equal(session.current(), before)
                assert.deepEqual(session.rejectedFiles(), [file])
                const diagnostics = await session.diagnose()
                assert.ok(
                    diagnostics.some(
                        (diagnostic) =>
                            diagnostic.code === 'TX1202' &&
                            path.resolve(
                                root,
                                diagnostic.location?.file ?? ''
                            ) === file
                    ),
                    JSON.stringify(diagnostics)
                )

                await session.apply({
                    changes: [{ kind: 'update', file, source: badge('p-4') }],
                })
                assert.deepEqual(session.rejectedFiles(), [])
                assert.deepEqual(await session.diagnose(), [])
                assert.match(session.css('app'), /\.p-4/u)
            } finally {
                await session.dispose()
            }
        }, 180_000)
    })
