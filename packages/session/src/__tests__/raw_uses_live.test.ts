/**
 * Live tier: a style passed to a raw class consumer fails the build (styling guide "Passing styles around", TX1502)
 * through the real session and children on the Tailwind edges, at the file and line of the consumer, and nothing is
 * committed; the supported forms build.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const STYLES = `import { tx } from '@tailwind-x/core'

export const s = tx.create({ base: { display: 'flex' }, active: { color: 'text-black' } })
`

const pickAnd = (use: string) => `import { tx } from '@tailwind-x/core'
import { s } from './styles.js'

const pick = (on: boolean) => (on ? s.active : s.base)

export const A = ({ on }: { on: boolean }) => ${use}
`

for (const edge of EDGES)
    describe(`raw class consumers on Tailwind ${edge}`, () => {
        test('a style through a helper into className is TX1502 at its line; the supported form builds', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.{ts,tsx}'], output: './dist/app.css' } } }\n`,
                'src/app.css': '@import "tailwindcss";\n',
                'src/styles.ts': STYLES,
                'src/A.tsx': pickAnd('<div className={pick(on)} />\n'),
            })
            const session = await Session.start({ root })
            try {
                const revision = await session.build()
                assert.deepEqual(
                    revision.diagnostics.map((diagnostic) => [
                        diagnostic.code,
                        path.relative(root, diagnostic.location!.file),
                        diagnostic.location!.line,
                        diagnostic.location!.column,
                    ]),
                    [['TX1502', 'src/A.tsx', 6, 63]]
                )
                await assert.rejects(session.commit(revision), /TX1502/u)
                assert.equal(
                    fs.existsSync(path.join(root, 'dist/app.css')),
                    false
                )

                fs.writeFileSync(
                    path.join(root, 'src/A.tsx'),
                    pickAnd('<div className={tx.className(pick(on))} />\n')
                )
                const fixed = await session.apply([
                    { file: path.join(root, 'src/A.tsx'), kind: 'change' },
                ])
                assert.deepEqual(fixed.diagnostics, [])
                assert.match(session.css(), /\.text-black/u)
            } finally {
                await session.dispose()
            }
        }, 180_000)
    })
