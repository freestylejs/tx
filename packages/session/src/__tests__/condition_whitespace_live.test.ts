/**
 * Live tier: a condition segment containing whitespace fails closed with TX1107 (error) on both Tailwind edges,
 * naming the written literal and suggesting the Tailwind spelling with `_` for spaces. Replacing spaces with `_`
 * commits cleanly and emits the rule.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { isBlocking } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const sourceWith = (segment: string) =>
    [
        "import { tx } from '@tailwind-x/core'",
        '',
        `const cond = tx.condition(${JSON.stringify(segment)})`,
        "const styles = tx.create({ card: { [cond]: { opacity: 'opacity-80' } } })",
        'export const cls = tx.className(styles.card)',
        '',
    ].join('\n')

for (const edge of EDGES)
    describe(`tx.condition() whitespace rejection on Tailwind ${edge}`, () => {
        test(
            'rejects whitespace with TX1107 and accepts the underscore spelling',
            { timeout: 180_000 },
            async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, {
                        'tx.config.ts':
                            "export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'] } } }\n",
                        'src/styles.css': '@import "tailwindcss";\n',
                        'src/base.ts':
                            "import { tx } from '@tailwind-x/core'\n\nexport const base = tx.style({ padding: 'p-2' })\n",
                    })
                )
                const session = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await session.start()
                    const file = path.join(root, 'src/card.ts')
                    await assert.rejects(
                        session.apply({
                            changes: [
                                {
                                    kind: 'create',
                                    file,
                                    source: sourceWith(
                                        '[& .prop-token::after]'
                                    ),
                                },
                            ],
                        }),
                        /TX1107/u
                    )
                    const diagnostics = await session.diagnose()
                    const hit = diagnostics.find(
                        (diagnostic) => diagnostic.code === 'TX1107'
                    )
                    assert.ok(hit, JSON.stringify(diagnostics))
                    assert.equal(isBlocking(hit), true)
                    assert.match(hit.message, /\[& \.prop-token::after\]/u)
                    assert.match(hit.message, /\[&_\.prop-token::after\]/u)
                    assert.match(
                        hit.suggestedResolution ?? '',
                        /\[&_\.prop-token::after\]/u
                    )

                    await session.apply({
                        changes: [
                            {
                                kind: 'update',
                                file,
                                source: sourceWith('[&_.prop-token::after]'),
                            },
                        ],
                    })
                    assert.deepEqual(await session.diagnose(), [])
                    assert.match(session.css('app'), /\.prop-token::after/u)
                } finally {
                    await session.dispose()
                }
            }
        )
    })
