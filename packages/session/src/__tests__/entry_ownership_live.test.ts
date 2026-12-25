/**
 * Entry membership follows the explicit facade boundary. Foreign @source
 * modules and facade-free importers are raw scanned, not compiled here.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const FILES = {
    'tx.config.ts': `export default { defaultEntry: 'app', entries: {
        app: { css: './app.css', include: ['./src/app/**/*.ts'] },
        admin: { css: './admin.css', include: ['./src/admin/**/*.ts'] },
    } }\n`,
    'app.css':
        '@import "tailwindcss";\n@source "./src/admin/**/*.ts";\n@source "./src/shared/**/*.ts";\n',
    'admin.css': '@import "tailwindcss";\n@theme { --color-admin: #123456; }\n',
    'src/app/styles.ts':
        "import { tx } from '@tailwind-x/core'\nexport const app = tx.style({ padding: 'p-4' })\n",
    'src/admin/styles.ts':
        "import { tx } from '@tailwind-x/core/entries/admin'\nexport const admin = tx.style({ backgroundColor: 'bg-admin' })\nexport const raw = 'underline'\n",
    'src/shared/bridge.ts':
        "import { admin } from '../admin/styles.js'\nexport const bridge = admin\nexport const raw = 'italic'\n",
}

for (const edge of ['4.0.0', '4.3.5'] as readonly Edge[])
    describe(
        `entry ownership on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('foreign explicit facades and their facade-free importers are raw-only in another entry', async () => {
                const root = edgeProject(edge, FILES)
                const session = await Session.start({ root, store: 'bypass' })
                try {
                    const revision = await session.build()
                    assert.deepEqual(revision.diagnostics, [])
                    const app = revision.entries.get('app')!
                    assert.equal(
                        app.program.files.has(
                            path.join(root, 'src/admin/styles.ts')
                        ),
                        false
                    )
                    assert.equal(
                        app.program.files.has(
                            path.join(root, 'src/shared/bridge.ts')
                        ),
                        false
                    )
                    assert.ok(app.css.includes('.underline'), app.css)
                    assert.ok(app.css.includes('.italic'), app.css)
                    const admin = revision.entries.get('admin')!
                    assert.ok(
                        admin.program.files.has(
                            path.join(root, 'src/admin/styles.ts')
                        )
                    )
                    assert.ok(admin.css.includes('.bg-admin'), admin.css)
                } finally {
                    await session.dispose()
                }
            })

            test('ownership follows project imports outside the admitted source union', async () => {
                const root = edgeProject(edge, {
                    ...FILES,
                    'app.css':
                        '@import "tailwindcss";\n@source "./src/shared/**/*.ts";\n',
                })
                const session = await Session.start({ root, store: 'bypass' })
                try {
                    const revision = await session.build()
                    assert.deepEqual(revision.diagnostics, [])
                    const app = revision.entries.get('app')!
                    const admin = path.join(root, 'src/admin/styles.ts')
                    assert.equal(
                        app.program.files.has(
                            path.join(root, 'src/shared/bridge.ts')
                        ),
                        false
                    )
                    assert.ok(
                        app.inputs.has(admin),
                        'the ownership-only read remains watched'
                    )
                    assert.ok(app.css.includes('.italic'))
                    await session.commit(revision)
                    assert.ok(
                        session.watchPlan().files.some((file) => file === admin)
                    )
                } finally {
                    await session.dispose()
                }
            })

            test('configured-elsewhere fallback excludes root-facade CSS discoveries', async () => {
                const root = edgeProject(edge, {
                    ...FILES,
                    'src/admin/styles.ts': FILES['src/admin/styles.ts'].replace(
                        '@tailwind-x/core/entries/admin',
                        '@tailwind-x/core'
                    ),
                    'src/shared/bridge.ts': 'export const raw = "italic"\n',
                })
                const session = await Session.start({ root, store: 'bypass' })
                try {
                    const revision = await session.build()
                    assert.deepEqual(revision.diagnostics, [])
                    assert.equal(
                        revision.entries
                            .get('app')!
                            .program.files.has(
                                path.join(root, 'src/admin/styles.ts')
                            ),
                        false
                    )
                    assert.ok(
                        revision.entries.get('app')!.css.includes('.underline')
                    )
                } finally {
                    await session.dispose()
                }
            })

            test('a retained explicit owner cannot consume another entry TX export through an unlisted wrapper', async () => {
                const root = edgeProject(edge, {
                    ...FILES,
                    'app.css': '@import "tailwindcss";\n',
                    'src/app/styles.ts':
                        "import { tx } from '@tailwind-x/core/entries/app'\nimport { bridge } from '../shared/bridge.js'\nexport const app = tx.className(bridge)\n",
                })
                const session = await Session.start({ root, store: 'bypass' })
                try {
                    const revision = await session.build()
                    assert.ok(
                        revision.diagnostics.some((d) => d.code === 'TX1006'),
                        JSON.stringify(revision.diagnostics)
                    )
                } finally {
                    await session.dispose()
                }
            })

            test('an owner change is seen by a proposal and apply, preserving the committed revision on failure', async () => {
                const root = edgeProject(edge, FILES)
                const file = path.join(root, 'src/admin/styles.ts')
                const original = fs.readFileSync(file, 'utf8')
                const batch = {
                    changes: [
                        {
                            kind: 'update' as const,
                            file,
                            source: original.replace(
                                '@tailwind-x/core/entries/admin',
                                '@tailwind-x/core/entries/app'
                            ),
                        },
                    ],
                }
                const session = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await session.start()
                    const before = session.current()
                    const css = session.css('app')
                    const result = await session.propose(batch)
                    assert.equal(result.kind, 'rejected')
                    if (result.kind === 'rejected')
                        assert.ok(
                            result.diagnostics.some((d) => d.code === 'TX1202')
                        )
                    assert.equal(session.current(), before)
                    assert.equal(fs.readFileSync(file, 'utf8'), original)
                    await assert.rejects(session.apply(batch))
                    assert.equal(session.current(), before)
                    assert.equal(session.css('app'), css)
                    await session.apply({
                        changes: [{ kind: 'update', file, source: original }],
                    })
                    assert.equal(session.css('app'), css)
                } finally {
                    await session.dispose()
                }
            })

            test('a valid proposal with ownership-only reads equals apply', async () => {
                const root = edgeProject(edge, {
                    ...FILES,
                    'app.css':
                        '@import "tailwindcss";\n@source "./src/shared/**/*.ts";\n',
                })
                const file = path.join(root, 'src/app/styles.ts')
                const session = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await session.start()
                    const before = session.current()
                    const batch = {
                        changes: [
                            {
                                kind: 'update' as const,
                                file,
                                source: FILES['src/app/styles.ts'].replace(
                                    'p-4',
                                    'p-6'
                                ),
                            },
                        ],
                    }
                    const result = await session.propose(batch)
                    assert.equal(result.kind, 'proposed')
                    assert.equal(session.current(), before)
                    if (result.kind !== 'proposed') return
                    await session.apply(batch)
                    assert.equal(session.css('app'), result.css('app'))
                } finally {
                    await session.dispose()
                }
            })

            test('namespace imports cannot bypass the foreign TX value check', async () => {
                const root = edgeProject(edge, {
                    ...FILES,
                    'app.css': '@import "tailwindcss";\n',
                    'src/app/styles.ts':
                        "import { tx } from '@tailwind-x/core/entries/app'\nimport * as other from '../admin/styles.js'\nexport const app = tx.className(other.admin)\n",
                })
                const session = await Session.start({ root, store: 'bypass' })
                try {
                    const revision = await session.build()
                    assert.ok(
                        revision.diagnostics.some((d) => d.code === 'TX1006'),
                        JSON.stringify(revision.diagnostics)
                    )
                } finally {
                    await session.dispose()
                }
            })

            for (const [label, imported, operand] of [
                [
                    'named',
                    "import { admin } from '../shared/barrel.js'",
                    'admin.admin',
                ],
                [
                    'namespace',
                    "import * as barrel from '../shared/barrel.js'",
                    'barrel.admin.admin',
                ],
            ])
                test(`${label} namespace re-exports cannot bypass foreign ownership`, async () => {
                    const root = edgeProject(edge, {
                        ...FILES,
                        'app.css': '@import "tailwindcss";\n',
                        'src/shared/barrel.ts':
                            "export * as admin from '../admin/styles.js'\n",
                        'src/app/styles.ts': `import { tx } from '@tailwind-x/core/entries/app'\n${imported}\nexport const app = tx.className(${operand})\n`,
                    })
                    const session = await Session.start({
                        root,
                        store: 'bypass',
                    })
                    try {
                        const revision = await session.build()
                        assert.ok(
                            revision.diagnostics.some(
                                (d) => d.code === 'TX1006'
                            ),
                            JSON.stringify(revision.diagnostics)
                        )
                    } finally {
                        await session.dispose()
                    }
                })

            test('ordinary JavaScript nested members stay runtime values through a foreign namespace re-export', async () => {
                const root = edgeProject(edge, {
                    ...FILES,
                    'app.css': '@import "tailwindcss";\n',
                    'src/shared/barrel.ts':
                        "export * as admin from '../admin/styles.js'\n",
                    'src/admin/styles.ts':
                        FILES['src/admin/styles.ts'] +
                        'export const labels = { ready: "Ready" }\n',
                    'src/app/styles.ts':
                        "import { tx } from '@tailwind-x/core/entries/app'\nimport * as barrel from '../shared/barrel.js'\nexport const app = tx.className(barrel.admin.labels.ready)\n",
                })
                const session = await Session.start({ root, store: 'bypass' })
                try {
                    const revision = await session.build()
                    assert.deepEqual(revision.diagnostics, [])
                    await session.commit(revision)
                    const file = path.join(root, 'src/app/styles.ts')
                    const residual = session.transform(
                        file,
                        fs.readFileSync(file, 'utf8')
                    )!
                    assert.ok(
                        residual.code.includes('barrel.admin.labels.ready'),
                        residual.code
                    )
                } finally {
                    await session.dispose()
                }
            })

            for (const [label, imported, operand] of [
                [
                    'named',
                    "import { admin } from '../shared/barrel.js'",
                    'admin',
                ],
                [
                    'namespace',
                    "import * as barrel from '../shared/barrel.js'",
                    'barrel.admin',
                ],
                [
                    'named namespace',
                    "import { tools } from '../shared/barrel.js'",
                    'tools.admin',
                ],
            ])
                test(`${label} unlisted same-entry barrels still refuse foreign TX producers`, async () => {
                    const root = edgeProject(edge, {
                        ...FILES,
                        'app.css': '@import "tailwindcss";\n',
                        'src/shared/barrel.ts':
                            "import { tx } from '@tailwind-x/core/entries/app'\nexport const local = tx.style({ padding: 'p-4' })\nexport { admin } from '../admin/styles.js'\nexport * as tools from '../admin/styles.js'\n",
                        'src/app/styles.ts': `import { tx } from '@tailwind-x/core/entries/app'\n${imported}\nexport const app = tx.className(${operand})\n`,
                    })
                    const session = await Session.start({
                        root,
                        store: 'bypass',
                    })
                    try {
                        const revision = await session.build()
                        assert.ok(
                            revision.diagnostics.some(
                                (d) => d.code === 'TX1006'
                            ),
                            JSON.stringify(revision.diagnostics)
                        )
                    } finally {
                        await session.dispose()
                    }
                })

            test('same-entry TX and JavaScript exports of an unlisted owned barrel are not foreign', async () => {
                const root = edgeProject(edge, {
                    ...FILES,
                    'app.css': '@import "tailwindcss";\n',
                    'src/shared/barrel.ts':
                        "import { tx } from '@tailwind-x/core/entries/app'\nexport const local = tx.style({ padding: 'p-4' })\nexport const labels = { ready: 'Ready' }\n",
                    'src/app/styles.ts':
                        "import { tx } from '@tailwind-x/core/entries/app'\nimport { local, labels } from '../shared/barrel.js'\nexport const app = tx.className(local, labels.ready)\n",
                })
                const session = await Session.start({ root, store: 'bypass' })
                try {
                    const revision = await session.build()
                    assert.deepEqual(revision.diagnostics, [])
                } finally {
                    await session.dispose()
                }
            })

            test('the root facade keeps compilation membership and default-entry authoring types', async () => {
                const root = edgeProject(edge, {
                    ...FILES,
                    'app.css': '@import "tailwindcss";\n',
                    'src/admin/styles.ts':
                        "import { tx } from '@tailwind-x/core'\nexport const admin = tx.style({ backgroundColor: 'bg-admin' })\n",
                })
                const session = await Session.start({ root, store: 'bypass' })
                try {
                    const revision = await session.build()
                    assert.deepEqual(revision.diagnostics, [])
                    assert.ok(
                        revision.entries
                            .get('admin')!
                            .program.files.has(
                                path.join(root, 'src/admin/styles.ts')
                            )
                    )
                } finally {
                    await session.dispose()
                }
            })
        }
    )
