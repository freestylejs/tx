/**
 * Live tier: the session's `reachableCss` (architecture §10) and `explain` (`tx check --explain`) on
 * both Tailwind edges: each explain reason with its origins, and reachable CSS equal to a fresh session given only the
 * import closure of the shipped modules.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'vitest'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const FILES = {
    'tx.config.ts': `export default {
    entries: {
        app: {
            css: './src/styles.css',
            include: ['./src/**/*.ts'],
            output: './dist/app.css',
            cssCandidates: ['italic'],
        },
    },
}
`,
    'src/styles.css': '@import "tailwindcss";\n@source "../extra";\n',
    'src/parts.ts': `import { tx } from '@tailwind-x/core'

export const pad = tx.style({ padding: 'p-2' })
`,
    'src/button.ts': `import { tx } from '@tailwind-x/core'
import { pad } from './parts'

export const s = tx.create({ base: { ...pad, color: 'text-red-500' } })
export const solid = tx.props(s.base)
`,
    'src/plain.ts': `export const note = 'underline'\n`,
    'extra/page.html': '<div class="uppercase"></div>\n',
}

for (const edge of EDGES)
    describe(
        `session queries on Tailwind ${edge}`,
        { timeout: 240_000 },
        () => {
            test('explain: every reason, with its origins and nearest class', async () => {
                const root = fs.realpathSync(edgeProject(edge, FILES))
                const session = await Session.start({ root, css: 'served' })
                try {
                    await session.commit(await session.build())
                    const answers = await session.explain([
                        'text-red-500',
                        'p-2',
                        'underline',
                        'uppercase',
                        'italic',
                        'flex',
                        'bgg-red-500',
                        'bg-nope-500',
                    ])
                    const of = (candidate: string) =>
                        answers.find(
                            (answer) => answer.candidate === candidate
                        )!
                    assert.deepEqual(of('text-red-500').origins, [
                        {
                            file: 'src/button.ts',
                            line: 4,
                            column: 53,
                            reason: 'tx-style',
                        },
                    ])
                    assert.equal(of('text-red-500').reason, 'tx-style')
                    assert.equal(of('text-red-500').emitted, true)
                    assert.equal(of('p-2').origins[0]?.file, 'src/parts.ts')
                    assert.equal(of('underline').reason, 'raw-class')
                    assert.deepEqual(of('underline').origins, [
                        {
                            file: 'src/plain.ts',
                            line: 1,
                            column: 22,
                            reason: 'raw-class',
                        },
                    ])
                    assert.equal(of('uppercase').reason, 'source-directive')
                    assert.equal(
                        of('uppercase').origins[0]?.file,
                        'extra/page.html'
                    )
                    assert.equal(of('italic').reason, 'css-entry')
                    assert.equal(of('flex').reason, 'not-found')
                    assert.equal(of('flex').emitted, false)
                    assert.equal(of('bgg-red-500').reason, 'not-a-class')
                    assert.equal(of('bgg-red-500').nearest, 'bg-red-500')
                    assert.equal(of('bg-nope-500').reason, 'unavailable')
                } finally {
                    await session.dispose()
                }
            })

            test('explain preserves custom utilities and rejected names that are also prototype members', async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, {
                        'tx.config.ts':
                            "export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'] } } }\n",
                        'src/styles.css':
                            '@import "tailwindcss";\n@utility constructor { padding: 1rem; }\n',
                        'src/plain.ts':
                            "export const classes = 'p-4 constructor toString __proto__ hasOwnProperty'\n",
                    })
                )
                const session = await Session.start({ root, css: 'served' })
                try {
                    const revision = await session.build()
                    assert.deepEqual(revision.diagnostics, [])
                    await session.commit(revision)
                    const candidates = [
                        'p-4',
                        'constructor',
                        'toString',
                        '__proto__',
                        'hasOwnProperty',
                    ]
                    const answers = await session.explain(candidates)
                    assert.deepEqual(
                        answers.map(({ candidate, emitted, reason }) => ({
                            candidate,
                            emitted,
                            reason,
                        })),
                        candidates.map((candidate, index) => ({
                            candidate,
                            emitted: index < 2,
                            reason: index < 2 ? 'raw-class' : 'not-a-class',
                        }))
                    )
                } finally {
                    await session.dispose()
                }
            })

            test('reachableCss equals a fresh session given only the import closure', async () => {
                const root = fs.realpathSync(edgeProject(edge, FILES))
                const session = await Session.start({ root, css: 'served' })
                let reachable: string
                try {
                    await session.commit(await session.build())
                    const full = session.css()
                    reachable = await session.reachableCss('app', [
                        'src/button.ts',
                    ])
                    assert.notEqual(reachable, full)
                    assert.match(reachable, /\.text-red-500/u)
                    assert.match(
                        reachable,
                        /\.p-2/u,
                        'the spread style is reachable'
                    )
                    assert.doesNotMatch(reachable, /\.underline/u)
                    assert.equal(session.css(), full, 'nothing is committed')
                    const again = await session.build()
                    assert.equal(
                        again.entries.get('app')!.css,
                        full,
                        'the full entry builds as before'
                    )
                } finally {
                    await session.dispose()
                }
                const fresh = await Session.start({
                    root,
                    css: 'served',
                    sourceFiles: {
                        app: [
                            path.join(root, 'src/button.ts'),
                            path.join(root, 'src/parts.ts'),
                        ],
                    },
                })
                try {
                    assert.equal(
                        (await fresh.build()).entries.get('app')!.css,
                        reachable
                    )
                } finally {
                    await fresh.dispose()
                }
            })
        }
    )
