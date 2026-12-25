/**
 * Live tier: a candidate query answers the committed state or refuses (session reference F), on both Tailwind edges.
 * A plugin saved before its `apply` respawns the user-code host at the next request; the query then throws TX0001
 * "changed after the committed revision", never a Level 1 answer of a respawned child (with a warm standby) nor its
 * `not-loaded` (without one). A built-in class answers the same before, and after the `apply` the new value is
 * answered. A plugin saved mid-edit, which no longer loads, is the same refusal with the load's failure as its cause,
 * never the raw host error; the committed revision stays, and a valid save and its `apply` answer. A plugin whose utility
 * takes arbitrary values only names no class, so its edit leaves the catalogue digest as it was: the query still
 * refuses, because the state's input identity (what it read) is not the committed one. That identity is everything the
 * entry's state had read when the run ended: an environment variable a plugin reads at load, and a data file it first reads
 * while a class compiles, count too; a malformed save of that file, which fails the host while it answers, is the
 * same refusal with its cause, never the raw host error.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import {
    ChildTailwindHost,
    defaultChildEntry,
    NodeHostSpawner,
} from '@tailwind-x/tailwind'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test, vi } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const plugin = (value: string) =>
    `export default { handler({ addUtilities }) { addUtilities({ '.ink-x': { 'text-decoration-color': '${value}' } }) } }\n`

const FILES = {
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': '@import "tailwindcss";\n@plugin "./plugin.mjs";\n',
    'src/plugin.mjs': plugin('red'),
    'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: 'p-4', textDecorationColor: 'ink-x' })\n`,
}

const CANDIDATES = ['ink-x', 'p-4']

const changed = (error: unknown) =>
    error instanceof TxError &&
    error.diagnostics.some(
        (diagnostic) =>
            diagnostic.code === 'TX0001' &&
            /the Tailwind state of entry app changed after the committed revision/u.test(
                diagnostic.message
            )
    )

/** A plugin whose `ink-x` takes arbitrary values only: it contributes no named class to the catalogue. */
const arbitraryOnly = (value: string) =>
    `export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': '${value}' }) }, { values: {} }) } }\n`

/** An arbitrary-only `ink-x` whose color is the environment variable `name`, read when the plugin loads. */
const fromEnv = (name: string) =>
    `const tone = process.env.${name}\nexport default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': tone }) }, { values: {} }) } }\n`

/** An arbitrary-only `ink-x` whose color is in `paint.txt`, read only while the class compiles. */
const FROM_DATA = `import fs from 'node:fs'\nexport default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': JSON.parse(fs.readFileSync(new URL('./paint.txt', import.meta.url), 'utf8')).color }) }, { values: {} }) } }\n`

const paint = (color: string) => `{ "color": "${color}" }\n`

const ARBITRARY_CARD = `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: 'p-4', textDecorationColor: 'ink-x-[1]' })\n`

/** The refusal, caused by the plugin that no longer loads. */
const unloadable = (error: unknown) =>
    changed(error) &&
    /plugin\.mjs/u.test(
        String((error as TxError).diagnostic.details?.['cause'] ?? '')
    )

/** What an editor saves mid-edit: a plugin module that does not parse. */
const MID_EDIT = 'export default {'

/** The classifications' CSS, one per candidate. */
const cssOf = (results: readonly { readonly css: string | null }[]) =>
    results.map((result) => result.css)

for (const edge of EDGES)
    describe(`candidate queries after a plugin save on Tailwind ${edge}`, () => {
        test('the public session, no standby: refused, never not-loaded; the new value after apply', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            try {
                await session.start()
                const classify = () =>
                    session.candidates('app', {
                        kinds: ['classify'],
                        candidates: CANDIDATES,
                    })
                const first = cssOf((await classify()).results.classify)
                assert.match(first[0] ?? '', /text-decoration-color: red/u)
                assert.match(first[1] ?? '', /padding/u)
                const file = path.join(root, 'src/plugin.mjs')
                fs.writeFileSync(file, plugin('blue'))
                await assert.rejects(classify(), changed)
                await assert.rejects(
                    session.candidates('app', {
                        kinds: ['validate'],
                        candidates: CANDIDATES,
                    }),
                    changed
                )
                await session.apply({ changes: [{ kind: 'update', file }] })
                const after = await classify()
                assert.match(
                    cssOf(after.results.classify)[0] ?? '',
                    /text-decoration-color: blue/u
                )
                assert.equal(cssOf(after.results.classify)[1], first[1])
            } finally {
                await session.dispose()
            }
        }, 180_000)

        test('the session with a warm standby: refused, never a Level 1 answer; the new value after apply', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const host = new ChildTailwindHost({
                spawner: new NodeHostSpawner(defaultChildEntry(), root),
            })
            const session = await Session.start({ root, host })
            try {
                await session.apply([])
                await session.warm()
                await vi.waitFor(() => assert.ok(host.standbyReady), {
                    timeout: 60_000,
                    interval: 50,
                })
                const classify = async () =>
                    (await session.candidates('app', ['classify'], CANDIDATES))
                        .classify
                const first = cssOf(await classify())
                assert.match(first[0] ?? '', /text-decoration-color: red/u)
                const file = path.join(root, 'src/plugin.mjs')
                fs.writeFileSync(file, plugin('blue'))
                await assert.rejects(classify(), changed)
                await session.apply([{ file, kind: 'change' }])
                const after = cssOf(await classify())
                assert.match(after[0] ?? '', /text-decoration-color: blue/u)
                assert.equal(after[1], first[1])
            } finally {
                await session.dispose()
            }
        }, 180_000)

        test('a plugin saved mid-edit, no standby: refused with its cause; a valid save and apply answer', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            try {
                await session.start()
                const before = session.current()
                const classify = () =>
                    session.candidates('app', {
                        kinds: ['classify'],
                        candidates: CANDIDATES,
                    })
                await classify()
                const file = path.join(root, 'src/plugin.mjs')
                fs.writeFileSync(file, MID_EDIT)
                await assert.rejects(classify(), unloadable)
                assert.equal(session.current(), before)
                fs.writeFileSync(file, plugin('blue'))
                await session.apply({ changes: [{ kind: 'update', file }] })
                assert.match(
                    cssOf((await classify()).results.classify)[0] ?? '',
                    /text-decoration-color: blue/u
                )
            } finally {
                await session.dispose()
            }
        }, 180_000)

        test('a plugin saved mid-edit, warm standby: refused with its cause; a valid save and apply answer', async () => {
            const root = fs.realpathSync(edgeProject(edge, FILES))
            const host = new ChildTailwindHost({
                spawner: new NodeHostSpawner(defaultChildEntry(), root),
            })
            const session = await Session.start({ root, host })
            try {
                const committed = await session.apply([])
                await session.warm()
                await vi.waitFor(() => assert.ok(host.standbyReady), {
                    timeout: 60_000,
                    interval: 50,
                })
                const classify = async () =>
                    (await session.candidates('app', ['classify'], CANDIDATES))
                        .classify
                await classify()
                const file = path.join(root, 'src/plugin.mjs')
                fs.writeFileSync(file, MID_EDIT)
                await assert.rejects(classify(), unloadable)
                assert.equal(session.current, committed)
                fs.writeFileSync(file, plugin('blue'))
                await session.apply([{ file, kind: 'change' }])
                assert.match(
                    cssOf(await classify())[0] ?? '',
                    /text-decoration-color: blue/u
                )
            } finally {
                await session.dispose()
            }
        }, 180_000)

        test('an arbitrary-only plugin edit: the committed answer or TX0001 before apply, the new value after', async () => {
            const root = fs.realpathSync(
                edgeProject(edge, {
                    ...FILES,
                    'src/plugin.mjs': arbitraryOnly('red'),
                    'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: 'p-4', textDecorationColor: 'ink-x-[1]' })\n`,
                })
            )
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            try {
                await session.start()
                const classify = () =>
                    session.candidates('app', {
                        kinds: ['classify'],
                        candidates: ['ink-x-[1]', 'p-4'],
                    })
                const first = await classify()
                assert.match(
                    cssOf(first.results.classify)[0] ?? '',
                    /text-decoration-color: red/u
                )
                const file = path.join(root, 'src/plugin.mjs')
                fs.writeFileSync(file, arbitraryOnly('blue'))
                const before = await classify().then(
                    (answer) => answer,
                    (error: unknown) => {
                        assert.ok(changed(error), String(error))
                        return null
                    }
                )
                if (before !== null) {
                    assert.equal(before.revision, first.revision)
                    assert.match(
                        cssOf(before.results.classify)[0] ?? '',
                        /text-decoration-color: red/u,
                        'an answer before apply is the committed one'
                    )
                }
                await session.apply({ changes: [{ kind: 'update', file }] })
                const after = await classify()
                assert.match(
                    cssOf(after.results.classify)[0] ?? '',
                    /text-decoration-color: blue/u
                )
                assert.equal(
                    cssOf(after.results.classify)[1],
                    cssOf(first.results.classify)[1]
                )
            } finally {
                await session.dispose()
            }
        }, 180_000)

        /**
         * A public session over an arbitrary-only plugin: committed red; after `edit` (no `apply`) the committed answer or
         * TX0001 (`refusal`, when given, is the only outcome allowed); after `recover` and its `apply`, the new CSS.
         */
        async function catalogueStable(input: {
            readonly plugin: string
            readonly files?: Readonly<Record<string, string>>
            readonly edit: (root: string) => void
            readonly refusal?: (error: unknown) => boolean
            readonly recover: (root: string) => readonly string[]
        }) {
            const root = fs.realpathSync(
                edgeProject(edge, {
                    ...FILES,
                    ...input.files,
                    'src/plugin.mjs': input.plugin,
                    'src/card.ts': ARBITRARY_CARD,
                })
            )
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            try {
                await session.start()
                const classify = () =>
                    session.candidates('app', {
                        kinds: ['classify'],
                        candidates: ['ink-x-[1]', 'p-4'],
                    })
                const first = await classify()
                assert.match(
                    cssOf(first.results.classify)[0] ?? '',
                    /text-decoration-color: red/u
                )
                input.edit(root)
                const before = await classify().then(
                    (answer) => answer,
                    (error: unknown) => {
                        assert.ok(
                            (input.refusal ?? changed)(error),
                            String(error)
                        )
                        return null
                    }
                )
                assert.ok(before === null || input.refusal === undefined)
                if (before !== null) {
                    assert.equal(before.revision, first.revision)
                    assert.match(
                        cssOf(before.results.classify)[0] ?? '',
                        /text-decoration-color: red/u,
                        'an answer before apply is the committed one'
                    )
                }
                const files = input.recover(root)
                await session.apply({
                    changes: files.map((file) => ({ kind: 'update', file })),
                })
                const after = cssOf((await classify()).results.classify)
                assert.equal(after[1], cssOf(first.results.classify)[1])
                return after[0] ?? ''
            } finally {
                await session.dispose()
            }
        }

        const BLUE = /text-decoration-color: blue/u

        test('an environment variable the plugin reads at load: the committed answer or TX0001, then blue', async () => {
            const name = `TX_H1_TONE_${edge.replaceAll('.', '_')}`
            process.env[name] = 'red'
            try {
                const after = await catalogueStable({
                    plugin: fromEnv(name),
                    edit: () => {
                        process.env[name] = 'blue'
                    },
                    recover: () => [],
                })
                assert.match(after, BLUE)
            } finally {
                delete process.env[name]
            }
        }, 180_000)

        test('a data file the plugin first reads while a class compiles: the committed answer or TX0001, then blue', async () => {
            const after = await catalogueStable({
                plugin: FROM_DATA,
                files: { 'src/paint.txt': paint('red') },
                edit: (root) =>
                    fs.writeFileSync(
                        path.join(root, 'src/paint.txt'),
                        paint('blue')
                    ),
                recover: (root) => [path.join(root, 'src/paint.txt')],
            })
            assert.match(after, BLUE)
        }, 180_000)

        test('that data file saved mid-edit fails the host while it answers: TX0001 with its cause, then blue', async () => {
            const after = await catalogueStable({
                plugin: FROM_DATA,
                files: { 'src/paint.txt': paint('red') },
                edit: (root) =>
                    fs.writeFileSync(path.join(root, 'src/paint.txt'), '{'),
                refusal: (error) =>
                    changed(error) &&
                    /JSON|Unexpected|Expected/u.test(
                        String(
                            (error as TxError).diagnostic.details?.['cause'] ??
                                ''
                        )
                    ),
                recover: (root) => {
                    const file = path.join(root, 'src/paint.txt')
                    fs.writeFileSync(file, paint('blue'))
                    return [file]
                },
            })
            assert.match(after, BLUE)
        }, 180_000)
    })
