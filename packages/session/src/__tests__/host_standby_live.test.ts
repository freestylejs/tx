/**
 * Live tier: the standby user-code host (architecture §6). A dev session readies one standby that reads Level 1 from its store
 * record and runs no user code; the respawn after an edited plugin is that standby, so Level 1 comes from its memory
 * instead of the record, and the outputs equal a fresh session's (I1). The promoted standby is replaced at once, so a
 * back-to-back edit respawns into the next one, awaited while it still reads Level 1. Warm work that finds the host
 * respawned (the next edit already on disk) does nothing, and the edit still equals one-shot.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
    ChildTailwindHost,
    defaultChildEntry,
    NodeHostSpawner,
} from '@tailwind-x/tailwind'
import { edgeProject } from '@tailwind-x/testkit'
import { describe, test, vi } from 'vitest'
import { EDGES, EditedProject } from './theme_harness.ts'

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

describe.each(EDGES)('the standby host on %s', { timeout: 240_000 }, (edge) => {
    test('a plugin edit respawns into the standby; Level 1 from its memory; equal to one-shot', async () => {
        const root = edgeProject(edge, FILES)
        const host = new ChildTailwindHost({
            spawner: new NodeHostSpawner(defaultChildEntry(), root),
        })
        const project = await EditedProject.start(root, ['src/card.ts'], {
            host,
        })
        try {
            assert.equal(host.spawns, 1)
            await project.session.warm()
            await vi.waitFor(() => assert.ok(host.standbyReady), {
                timeout: 60_000,
                interval: 50,
            })
            assert.equal(host.spawns, 2, 'the live host and its standby')

            const edited = await project.edit({
                'src/plugin.mjs': plugin('#f43f5e'),
            })
            assert.ok(edited !== null)
            assert.equal(
                host.spawns,
                3,
                'the respawn is the standby, and the next standby is readied at once'
            )
            // A fresh child would read the record ('hit'); the standby answers from memory.
            const levelOne = (revision: NonNullable<typeof edited>) =>
                revision.stages.find((stage) =>
                    stage.stage.endsWith(': knowledge')
                )?.notes['level 1']
            assert.equal(levelOne(edited), 'none')
            assert.match(project.css(), /text-decoration-color: #f43f5e/u)
            await project.same('plugin edited, from the standby')

            // Back to back, with no warm between: the respawn is the standby readied at the last promotion.
            const again = await project.edit({
                'src/plugin.mjs': plugin('#22c55e'),
            })
            assert.ok(again !== null)
            assert.equal(host.spawns, 4)
            assert.equal(levelOne(again), 'none')
            assert.match(project.css(), /text-decoration-color: #22c55e/u)
            await project.same('plugin edited back to back, from the standby')
        } finally {
            await project.dispose()
        }
    })

    test("the session's environment changed while a standby was ready: the next edit builds with the new value", async () => {
        const name = 'TX_STANDBY_INK'
        process.env[name] = '#0ea5e9'
        const root = edgeProject(edge, {
            ...FILES,
            'src/plugin.mjs': `const ink = process.env.${name}\nexport default { handler({ addUtilities }) { addUtilities({ '.ink-x': { 'text-decoration-color': ink } }) } }\n`,
        })
        const host = new ChildTailwindHost({
            spawner: new NodeHostSpawner(defaultChildEntry(), root),
        })
        const project = await EditedProject.start(root, ['src/card.ts'], {
            host,
        })
        try {
            await project.session.warm()
            await vi.waitFor(() => assert.ok(host.standbyReady), {
                timeout: 60_000,
                interval: 50,
            })
            // The standby was spawned under the old value; a plugin it loaded would read that one.
            process.env[name] = '#f43f5e'
            const edited = await project.edit({
                'src/card.ts': `${FILES['src/card.ts']}// edited\n`,
            })
            assert.ok(edited !== null, JSON.stringify(project.reported))
            assert.match(project.css(), /text-decoration-color: #f43f5e/u)
            await project.same(
                'the environment changed while a standby was ready'
            )
        } finally {
            delete process.env[name]
            await project.dispose()
        }
    })

    test('warm while the next plugin edit is on disk: the host respawned, warm does nothing; the edit equals one-shot', async () => {
        const root = edgeProject(edge, FILES)
        // A first session stores the knowledge, so the next one's Level 2 comes from the store and its warm asks the host.
        await (await EditedProject.start(root, ['src/card.ts'])).dispose()
        const host = new ChildTailwindHost({
            spawner: new NodeHostSpawner(defaultChildEntry(), root),
        })
        const project = await EditedProject.start(root, ['src/card.ts'], {
            host,
        })
        try {
            assert.equal(host.spawns, 1)
            // The edit is written before its event is applied: the warm queued behind the last commit runs first.
            fs.writeFileSync(
                path.join(root, 'src/plugin.mjs'),
                plugin('#f43f5e')
            )
            await project.session.warm()
            assert.equal(
                host.spawns,
                2,
                'the changed plugin respawned the host'
            )
            const edited = await project.edit({
                'src/plugin.mjs': plugin('#f43f5e'),
            })
            assert.ok(edited !== null)
            assert.match(project.css(), /text-decoration-color: #f43f5e/u)
            await project.same('plugin edited while warm ran')
        } finally {
            await project.dispose()
        }
    })
})
