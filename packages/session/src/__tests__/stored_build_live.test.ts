/**
 * Live tier: stored builds (architecture §7) through `Session` on the Tailwind edges. A stored build reads Level 1's
 * head, Level 2's reply and the facts earlier builds asked for, and asks the user-code host for no knowledge; it equals
 * `--no-cache` byte for byte. A new class asks the host once (its knowledge built first), then is stored; a changed
 * stylesheet misses Level 2 and never Level 1; `warm` builds the host's knowledge between edits; a plugin that reads a
 * file while a class compiles keeps its knowledge out of the store.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'vitest'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import type { StageTiming } from '../pipeline/stage_clock.ts'
import { type Revision, Session } from '../session.ts'
import { STORE_DIRECTORY, type StoreMode } from '../store/knowledge_store.ts'
import { generatedTypes } from './theme_harness.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const buttonOf = (extra = '') => `import { tx } from '@tailwind-x/core'

export const s = tx.create({
    base: { padding: ['p-4', 'pt-2'], color: 'text-red-500'${extra} },
    gap: { gap: 'gap-[13px]' },
})

export const solid = tx.props(s.base, s.gap)
`

function projectOn(edge: Edge, files: Record<string, string> = {}): string {
    return edgeProject(edge, {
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
        'src/styles.css': '@import "tailwindcss";\n',
        'src/button.ts': buttonOf(),
        ...files,
    })
}

interface Run {
    readonly stages: readonly StageTiming[]
    readonly css: string
    readonly residual: string | null
    readonly summary: string
    readonly diagnostics: string
    readonly types: ReadonlyMap<string, string>
}

function outputOf(root: string, session: Session, revision: Revision): Run {
    const button = path.join(root, 'src/button.ts')
    return {
        stages: revision.stages,
        css: session.css(),
        residual:
            session.transform(button, fs.readFileSync(button, 'utf8'))?.code ??
            null,
        summary: JSON.stringify(
            revision.entries.get(session.config.defaultEntry)?.summary
        ),
        diagnostics: JSON.stringify(revision.diagnostics),
        types: generatedTypes(root),
    }
}

async function run(root: string, store: StoreMode = 'read-write') {
    const session = await Session.start({ root, store, css: 'served' })
    try {
        const revision = await session.build()
        await session.commit(revision)
        await session.renderTypes(revision)
        return outputOf(root, session, revision)
    } finally {
        await session.dispose()
    }
}

/** The notes of the stage named `<entry>: <name>`, `undefined` when it did not run. */
/** A stage's notes by name: a load runs Level 1 alongside the analysis, as one stage (`level 1, analyze`). */
const notesOf = (result: Pick<Run, 'stages'>, name: string) =>
    result.stages.find((stage) =>
        stage.stage
            .slice(stage.stage.indexOf(': ') + 2)
            .split(', ')
            .includes(name)
    )?.notes

const records = (root: string, type: string): number => {
    const directory = path.join(root, STORE_DIRECTORY)
    return fs.existsSync(directory)
        ? fs
              .readdirSync(directory)
              .filter((name) => name.startsWith(`${type}.`)).length
        : 0
}

const same = (left: Run, right: Run) => {
    assert.equal(left.css, right.css)
    assert.equal(left.residual, right.residual)
    assert.equal(left.summary, right.summary)
    assert.equal(left.diagnostics, right.diagnostics)
    assert.deepEqual(left.types, right.types)
}

for (const edge of EDGES)
    describe(`stored builds on Tailwind ${edge}`, { timeout: 300_000 }, () => {
        test('a stored build asks the host for no knowledge and equals --no-cache', async () => {
            const root = projectOn(edge)
            const bypass = await run(root, 'bypass')
            const cold = await run(root)
            same(cold, bypass)
            assert.equal(notesOf(cold, 'knowledge')?.['level 2'], 'host')
            assert.equal(notesOf(cold, 'store')?.stored, 'written')
            for (const type of [
                'tx-level-one',
                'tx-level-one-head',
                'tx-level-two',
                'tx-level-two-facts',
            ])
                assert.equal(records(root, type), 1, type)

            const stored = await run(root)
            same(stored, bypass)
            assert.equal(notesOf(stored, 'level 1')?.['level 1'], 'head')
            assert.equal(notesOf(stored, 'knowledge')?.['level 2'], 'stored')
            assert.ok(
                Number(notesOf(stored, 'knowledge')?.['stored facts']) > 0
            )
            const compile = notesOf(stored, 'compile')
            assert.equal(compile?.['facts asked'], 0)
            assert.equal(compile?.['level 2 ms'], undefined, 'no host Level 2')
            assert.equal(
                notesOf(stored, 'store'),
                undefined,
                'nothing to store'
            )

            const readOnly = await run(root, 'read-only')
            same(readOnly, bypass)
            assert.equal(notesOf(readOnly, 'knowledge')?.['level 2'], 'stored')
        })

        test('a new class asks the host once, its knowledge built first; then it is stored', async () => {
            const root = projectOn(edge)
            await run(root)
            fs.writeFileSync(
                path.join(root, 'src/button.ts'),
                buttonOf(", margin: 'm-3'")
            )
            const added = await run(root)
            same(added, await run(root, 'bypass'))
            const compile = notesOf(added, 'compile')
            assert.ok(Number(compile?.['facts asked']) >= 1)
            assert.equal(compile?.['level 1'], 'hit', 'Level 1 from its record')
            assert.notEqual(compile?.['level 2 ms'], undefined, 'host Level 2')
            assert.equal(notesOf(added, 'store')?.stored, 'written')
            assert.equal(records(root, 'tx-level-two-facts'), 1)

            const again = await run(root)
            assert.equal(notesOf(again, 'compile')?.['facts asked'], 0)
            assert.equal(notesOf(again, 'store'), undefined)
            same(again, added)
        })

        test('a changed stylesheet misses Level 2, never Level 1', async () => {
            const root = projectOn(edge)
            await run(root)
            fs.writeFileSync(
                path.join(root, 'src/styles.css'),
                '@import "tailwindcss";\n@utility tab-x { tab-size: 3; }\n'
            )
            const edited = await run(root)
            same(edited, await run(root, 'bypass'))
            assert.equal(notesOf(edited, 'level 1')?.['level 1'], 'head')
            assert.equal(notesOf(edited, 'knowledge')?.['level 2'], 'host')
            assert.equal(records(root, 'tx-level-two'), 2)
            assert.equal(records(root, 'tx-level-one'), 1)
        })

        test('warm builds the host knowledge between edits: the next new class asks only for its facts', async () => {
            const root = projectOn(edge)
            await run(root)
            const session = await Session.start({ root, css: 'served' })
            try {
                const first = await session.build()
                await session.commit(first)
                assert.equal(notesOf(first, 'knowledge')?.['level 2'], 'stored')
                await session.warm()
                const button = path.join(root, 'src/button.ts')
                fs.writeFileSync(button, buttonOf(", margin: 'm-5'"))
                const edited = await session.apply([
                    { file: button, kind: 'change' },
                ])
                const compile = notesOf(edited, 'compile')
                assert.ok(Number(compile?.['facts asked']) >= 1)
                assert.equal(compile?.['level 2 ms'], undefined, 'warm')
                same(outputOf(root, session, edited), await run(root, 'bypass'))
            } finally {
                await session.dispose()
            }
        })

        test('a shared plugin helper edit invalidates every consuming entry', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': `export default {
    defaultEntry: 'app',
    entries: {
        app: { css: './src/app.css', include: ['./src/app/**/*.ts'], output: './dist/app.css' },
        admin: { css: './src/admin.css', include: ['./src/admin/**/*.ts'], output: './dist/admin.css' },
    },
}\n`,
                'src/app.css':
                    '@import "tailwindcss";\n@plugin "../node_modules/cj-plugins/a.mjs";\n',
                'src/admin.css':
                    '@import "tailwindcss";\n@plugin "../node_modules/cj-plugins/b.mjs";\n',
                'src/app/view.ts':
                    "import { tx } from '@tailwind-x/core'\nconst s = tx.style({ color: 'shared-color' })\nexport const name = tx.className(s)\n",
                'src/admin/view.ts':
                    "import { tx } from '@tailwind-x/core/entries/admin'\nconst s = tx.style({ color: 'shared-color' })\nexport const name = tx.className(s)\n",
                'node_modules/cj-plugins/package.json': '{"type":"module"}\n',
                'node_modules/cj-plugins/a.mjs':
                    "import { color } from './shared.mjs'\nexport default { handler({ addUtilities }) { addUtilities({ '.shared-color': { color } }) } }\n",
                'node_modules/cj-plugins/b.mjs':
                    "import { color } from './shared.mjs'\nexport default { handler({ addUtilities }) { addUtilities({ '.shared-color': { color } }) } }\n",
                'node_modules/cj-plugins/shared.mjs':
                    "import fs from 'node:fs'\nexport const color = fs.readFileSync(new URL('./color.txt', import.meta.url), 'utf8').trim()\n",
                'node_modules/cj-plugins/color.txt': 'red\n',
            })
            const session = await Session.start({ root })
            try {
                await session.commit(await session.build())
                for (const entry of ['app', 'admin'])
                    assert.match(session.css(entry), /color: red/u)
                const file = path.join(
                    root,
                    'node_modules/cj-plugins/color.txt'
                )
                fs.writeFileSync(file, 'blue\n')
                const edited = await session.apply([{ file, kind: 'change' }])
                for (const entry of ['app', 'admin'])
                    assert.match(
                        session
                            .css(entry)
                            .match(/\.shared-color\s*\{[^}]*\}/u)?.[0] ?? '',
                        /color: blue/u,
                        entry
                    )
                await session.renderTypes(edited)
                const types = generatedTypes(root)
                const fresh = await Session.start({ root, store: 'bypass' })
                try {
                    const revision = await fresh.build()
                    await fresh.commit(revision)
                    await fresh.renderTypes(revision)
                    assert.deepEqual(types, generatedTypes(root))
                    for (const entry of ['app', 'admin']) {
                        assert.equal(session.css(entry), fresh.css(entry))
                        const module = path.join(root, `src/${entry}/view.ts`)
                        const actual = session.transform(module)
                        const expected = fresh.transform(module)
                        assert.ok(actual, `${entry} has a residual`)
                        assert.ok(expected, `${entry} has a fresh residual`)
                        assert.equal(actual.code, expected.code)
                        assert.ok(
                            edited.entries.get(entry)!.inputs.has(file),
                            `${entry} records the shared data`
                        )
                    }
                } finally {
                    await fresh.dispose()
                }
            } finally {
                await session.dispose()
            }
        })

        test('a plugin that reads a file while a class compiles keeps that knowledge out of the store', async () => {
            const root = projectOn(edge, {
                'src/styles.css':
                    '@import "tailwindcss";\n@plugin "./lazy.cjs";\n',
                'src/lazy.cjs': `const fs = require('node:fs')
const path = require('node:path')
module.exports = function ({ matchUtilities }) {
    matchUtilities(
        { lazy: () => ({ 'tab-size': fs.readFileSync(path.join(__dirname, 'lazy.txt'), 'utf8').trim() }) },
        { values: { one: '1' } }
    )
}
`,
                'src/lazy.txt': '4\n',
                'src/button.ts': buttonOf(", tabSize: 'lazy-one'"),
            })
            const cold = await run(root)
            assert.equal(notesOf(cold, 'store')?.stored, 'reads changed')
            assert.equal(records(root, 'tx-level-two'), 0)
            fs.writeFileSync(path.join(root, 'src/lazy.txt'), '8\n')
            const edited = await run(root)
            assert.match(edited.css, /tab-size: 8/u)
            same(edited, await run(root, 'bypass'))
        })
    })
