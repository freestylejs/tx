/**
 * Live tier: a dev host's work after a commit (architecture §8) with back-to-back plugin saves, in the Vite host's order:
 * commit, the work after it queued, the next save's apply. When that apply is accepted before the work starts, the
 * work does nothing; when the save is on disk while the work renders, the render stops at its next step instead of
 * loading the edited state, so no false TX0001 is reported. The last commit's own work renders types equal to
 * one-shot (I1).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import {
    EDGES,
    EditedProject,
    generatedTypes,
    oneShot,
} from './theme_harness.ts'

const plugin = (value: string) =>
    `export default { handler({ addUtilities }) { addUtilities({ '.ink-x': { 'text-decoration-color': '${value}' } }) } }\n`

const FILES = {
    'package.json': '{ "name": "@acme/web", "version": "1.0.0" }\n',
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
    'src/styles.css': '@import "tailwindcss";\n@plugin "./plugin.mjs";\n',
    'src/plugin.mjs': plugin('#0ea5e9'),
    'src/card.ts': `import { tx } from '@tailwind-x/core'

const card = tx.style({ padding: 'p-4', textDecorationColor: 'ink-x' })
export const props = tx.props(card)
`,
}

describe.each(EDGES)(
    'work after a commit on %s',
    { timeout: 240_000 },
    (edge) => {
        test('back-to-back plugin saves supersede the work after each commit quietly; the last equals one-shot', async () => {
            const root = edgeProject(edge, FILES)
            const project = await EditedProject.start(root, ['src/card.ts'])
            const file = path.join(root, 'src/plugin.mjs')
            const save = (value: string) => {
                fs.writeFileSync(file, plugin(value))
                return project.session.apply([{ file, kind: 'change' }])
            }
            try {
                // The next save's apply is accepted before the work after the commit starts: that work does nothing.
                await save('#f43f5e')
                const queued = project.session.afterCommit({ warm: true })
                const next = save('#a855f7')
                await queued
                await next

                // The next save is on disk while the work after the commit renders; its apply follows at once.
                fs.writeFileSync(file, plugin('#22c55e'))
                const running = project.session.afterCommit({ warm: true })
                await new Promise((resolve) => setImmediate(resolve))
                const last = project.session.apply([{ file, kind: 'change' }])
                await running
                await last

                await project.session.afterCommit({ warm: true })
                const types = generatedTypes(root)
                assert.match(project.css(), /text-decoration-color: #22c55e/u)
                const expected = await oneShot(root, project.modules)
                assert.deepEqual(expected.diagnostics, [])
                assert.deepEqual(types, expected.types)
            } finally {
                await project.dispose()
            }
        })

        test("a failed successor preserves the last commit's pending types", async () => {
            const root = edgeProject(edge, FILES)
            const project = await EditedProject.start(root, ['src/card.ts'])
            const css = path.join(root, 'src/styles.css')
            const card = path.join(root, 'src/card.ts')
            try {
                await project.session.renderTypes()
                const before = generatedTypes(root)
                fs.writeFileSync(
                    css,
                    `${FILES['src/styles.css']}@theme { --color-just-committed: #123456; }\n`
                )
                const committed = await project.session.apply([
                    { file: css, kind: 'change' },
                ])
                const work = project.session.afterCommit({ warm: false })
                fs.writeFileSync(
                    card,
                    FILES['src/card.ts'].replace(
                        "padding: 'p-4'",
                        "padding: 'text-red-500'"
                    )
                )
                const failed = project.session.apply([
                    { file: card, kind: 'change' },
                ])
                await assert.rejects(failed, /TX12/u)
                await work
                await project.session.settled()
                assert.equal(project.session.current, committed)
                const types = generatedTypes(root)
                // The rejected source edit is not part of the last commit's reference build.
                fs.writeFileSync(card, FILES['src/card.ts'])
                const expected = await oneShot(root, project.modules)
                assert.deepEqual(expected.diagnostics, [])
                assert.ok(
                    !isDeepStrictEqual(expected.types, before),
                    'the valid commit changes the type output'
                )
                assert.ok(
                    isDeepStrictEqual(types, expected.types),
                    'the last commit is rendered without another edit'
                )
            } finally {
                await project.dispose()
            }
        })
    }
)

describe.each(EDGES)(
    'failed-apply state guards on %s',
    { timeout: 240_000 },
    (edge) => {
        test('a retry reports a genuinely changed Tailwind state and never publishes its types for an older commit', async () => {
            const root = edgeProject(edge, FILES)
            const project = await EditedProject.start(root, ['src/card.ts'])
            const css = path.join(root, 'src/styles.css')
            const card = path.join(root, 'src/card.ts')
            const valid = `${FILES['src/styles.css']}@theme { --color-last-valid: #123456; }\n`
            try {
                await project.session.renderTypes()
                const before = generatedTypes(root)
                fs.writeFileSync(css, valid)
                const committed = await project.session.apply([
                    { file: css, kind: 'change' },
                ])
                const work = project.session.afterCommit({ warm: false })
                const diagnosed = assert.rejects(work, /TX0001/u)
                fs.writeFileSync(
                    css,
                    `${FILES['src/styles.css']}@theme { --color-rejected-state: #654321; }\n`
                )
                fs.writeFileSync(
                    card,
                    FILES['src/card.ts'].replace(
                        "padding: 'p-4'",
                        "padding: 'text-red-500'"
                    )
                )
                const failed = project.session.apply([
                    { file: css, kind: 'change' },
                    { file: card, kind: 'change' },
                ])
                await assert.rejects(failed, /TX12/u)
                await diagnosed
                await project.session.settled()
                assert.equal(project.session.current, committed)
                assert.deepEqual(generatedTypes(root), before)

                fs.writeFileSync(css, valid)
                fs.writeFileSync(card, FILES['src/card.ts'])
                await project.session.afterCommit({ warm: false })
                const types = generatedTypes(root)
                const expected = await oneShot(root, project.modules)
                assert.ok(isDeepStrictEqual(types, expected.types))
                assert.ok(!isDeepStrictEqual(types, before))
            } finally {
                await project.dispose()
            }
        })
    }
)
