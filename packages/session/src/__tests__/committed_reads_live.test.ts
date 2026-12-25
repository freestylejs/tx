/**
 * Live tier: what a candidate query checks of the committed run's reads (session reference F), on both Tailwind
 * edges. Another entry's stylesheet is not one of them: in a project of two entries, an `apply` of one entry's
 * stylesheet keeps the other entry, whose queries answer as before. A plugin's reads while classes compile are, for
 * every entry: one plugin two entries load keeps what it read for the first, so a save of that file refuses both
 * entries' queries until `apply`. And the state that answers must have read what the committed run read: a data file
 * saved and then undone while a respawned child loads the state and reads the save is refused, never the saved bytes'
 * answer under the committed revision (the disk shows the committed bytes again by then); a save that does not parse,
 * undone the same way, is the same refusal with the parse failure as its cause, never the raw host error.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'
import { Session } from '../session.ts'
import { stagesOf } from './theme_harness.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const TWO_ENTRIES = {
    'tx.config.ts': `export default { entries: {
        app: { css: './app.css', include: ['./app.ts'], output: './dist/app.css' },
        admin: { css: './admin.css', include: ['./admin.ts'], output: './dist/admin.css' },
    } }\n`,
    'app.css': '@import "tailwindcss";\n',
    'admin.css': '@import "tailwindcss";\n',
    'app.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ padding: 'p-4' })\n`,
    'admin.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ padding: 'p-4' })\n`,
}

/** The refusal of a query on `entry`. */
const changedOf = (entry: string) => (error: unknown) =>
    error instanceof TxError &&
    error.diagnostics.some(
        (diagnostic) =>
            diagnostic.code === 'TX0001' &&
            diagnostic.message.includes(
                `the Tailwind state of entry ${entry} changed after the committed revision`
            )
    )

const changed = changedOf('app')

const causeOf = (error: unknown) =>
    String((error as TxError).diagnostic.details?.['cause'] ?? '')

const paint = (color: string) => `{ "color": "${color}" }\n`

/**
 * An arbitrary-only `ink-x` whose color is in `paint.txt`, read each time the class compiles. The first time a child
 * reads anything but the committed red bytes, it writes `signal` (outside the project) and holds the answer for two
 * seconds before it parses them, so the test can undo the save while that child's answer is pending.
 */
const holding = (signal: string) =>
    `import fs from 'node:fs'
let signalled = false
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => {
    const text = fs.readFileSync(new URL('./paint.txt', import.meta.url), 'utf8')
    if (text !== ${JSON.stringify(paint('red'))} && !signalled) {
        signalled = true
        fs.writeFileSync(${JSON.stringify(signal)}, 'read')
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000)
    }
    return { 'text-decoration-color': JSON.parse(text).color }
} }, { values: {} }) } }
`

/** One plugin both entries load, whose `ink-x` reads `palette.json` once, the first time a class compiles, and keeps it. */
const CACHING = `import fs from 'node:fs'
let palette
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => {
    palette ??= JSON.parse(fs.readFileSync(new URL('./palette.json', import.meta.url), 'utf8'))
    return { 'text-decoration-color': palette.color }
} }, { values: {} }) } }
`

/** Alpha's plugin reads `palette.json` when it loads; beta's own plugin reads it each time its `ink-x` compiles. */
const MIXED_READS = {
    'tx.config.ts': `export default { entries: {
        alpha: { css: './alpha.css', include: ['./alpha.ts'], output: './dist/alpha.css' },
        beta: { css: './beta.css', include: ['./beta.ts'], output: './dist/beta.css' },
    } }\n`,
    'alpha.css': '@import "tailwindcss";\n@plugin "./alpha.mjs";\n',
    'beta.css': '@import "tailwindcss";\n@plugin "./beta.mjs";\n',
    'alpha.mjs': `import fs from 'node:fs'
const palette = JSON.parse(fs.readFileSync(new URL('./palette.json', import.meta.url), 'utf8'))
export default { handler({ addUtilities }) { addUtilities({ '.ink-a': { 'text-decoration-color': palette.color } }) } }
`,
    'beta.mjs': `import fs from 'node:fs'
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': JSON.parse(fs.readFileSync(new URL('./palette.json', import.meta.url), 'utf8')).color }) }, { values: {} }) } }
`,
    'palette.json': paint('red'),
    'alpha.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ textDecorationColor: 'ink-a' })\n`,
    'beta.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ textDecorationColor: 'ink-x-[1]' })\n`,
}

/** The variable alpha's plugin reads when it loads. */
const ALPHA_TONE = 'TX_COMMITTED_READS_ALPHA_TONE'

/** Alpha's stylesheet: `alpha.json` is one of its scanned sources too, so an edit of it is alpha's alone. */
const ALPHA_CSS =
    '@import "tailwindcss";\n@source "./alpha.json";\n@plugin "./alpha.mjs";\n'

/**
 * Alpha's plugin reads `ALPHA_TONE` when it loads and `alpha.json` each time its `ink-x` compiles; beta loads no
 * plugin.
 */
const PRIVATE_READS = {
    'tx.config.ts': `export default { entries: {
        alpha: { css: './alpha.css', include: ['./alpha.ts'], output: './dist/alpha.css' },
        beta: { css: './beta.css', include: ['./beta.ts'], output: './dist/beta.css' },
    } }\n`,
    'alpha.css': ALPHA_CSS,
    'beta.css': '@import "tailwindcss";\n',
    'alpha.mjs': `import fs from 'node:fs'
const tone = process.env.${ALPHA_TONE}
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': JSON.parse(fs.readFileSync(new URL('./alpha.json', import.meta.url), 'utf8')).color, 'outline-color': tone }) }, { values: {} }) } }
`,
    'alpha.json': paint('red'),
    'alpha.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ textDecorationColor: 'ink-x-[1]' })\n`,
    'beta.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ padding: 'p-4' })\n`,
}

const SHARED_PLUGIN = {
    'tx.config.ts': `export default { entries: {
        alpha: { css: './alpha.css', include: ['./alpha.ts'], output: './dist/alpha.css' },
        beta: { css: './beta.css', include: ['./beta.ts'], output: './dist/beta.css' },
    } }\n`,
    'alpha.css': '@import "tailwindcss";\n@plugin "./plugin.mjs";\n',
    'beta.css': '@import "tailwindcss";\n@plugin "./plugin.mjs";\n',
    'plugin.mjs': CACHING,
    'palette.json': paint('red'),
    'alpha.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ textDecorationColor: 'ink-x-[1]' })\n`,
    'beta.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ textDecorationColor: 'ink-x-[1]' })\n`,
}

/** The classifications' CSS, one per candidate. */
const cssOf = (results: readonly { readonly css: string | null }[]) =>
    results.map((result) => result.css)

/** Resolves once `ready()` holds, polling; rejects after `ms`. */
async function until(ready: () => boolean, ms = 120_000): Promise<void> {
    const end = Date.now() + ms
    while (!ready()) {
        if (Date.now() > end) throw new Error('timed out waiting')
        await new Promise((resolve) => setTimeout(resolve, 10))
    }
}

for (const edge of EDGES)
    describe(`committed reads of a candidate query on Tailwind ${edge}`, () => {
        test("two entries: an apply of one entry's stylesheet keeps the other, whose queries answer as before", async () => {
            const root = fs.realpathSync(edgeProject(edge, TWO_ENTRIES))
            const session = await Session.start({ root, css: 'served' })
            try {
                await session.apply([])
                const classify = async (entry: string) =>
                    cssOf(
                        (await session.candidates(entry, ['classify'], ['p-4']))
                            .classify
                    )
                const admin = await classify('admin')
                assert.match(admin[0] ?? '', /padding/u)
                const file = path.join(root, 'app.css')
                fs.writeFileSync(
                    file,
                    '@import "tailwindcss";\n@theme {\n  --spacing: 0.5rem;\n}\n'
                )
                const revision = await session.apply([{ file, kind: 'change' }])
                assert.ok(stagesOf(revision, 'app').length > 0, 'app ran')
                assert.deepEqual(stagesOf(revision, 'admin'), [], 'admin kept')
                assert.deepEqual(
                    await classify('admin'),
                    admin,
                    "the kept entry answers: its state never read the other entry's stylesheet"
                )
                assert.match((await classify('app'))[0] ?? '', /padding/u)
                assert.deepEqual(
                    await classify('admin'),
                    admin,
                    'and again after the edited entry answered'
                )
            } finally {
                await session.dispose()
            }
        }, 180_000)

        test('a data file saved, then undone while a respawned child reads the save: refused, never the saved answer', async () => {
            const signal = path.join(
                fs.mkdtempSync(path.join(os.tmpdir(), 'tx-signal-')),
                'read'
            )
            const root = fs.realpathSync(
                edgeProject(edge, {
                    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
                    'src/styles.css':
                        '@import "tailwindcss";\n@plugin "./plugin.mjs";\n',
                    'src/plugin.mjs': holding(signal),
                    'src/paint.txt': paint('red'),
                    'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ textDecorationColor: 'ink-x-[1]' })\n`,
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
                        candidates: ['ink-x-[1]'],
                    })
                const first = await classify()
                assert.match(
                    cssOf(first.results.classify)[0] ?? '',
                    /text-decoration-color: red/u
                )
                const data = path.join(root, 'src/paint.txt')
                fs.writeFileSync(data, paint('blue'))
                const pending = classify().then(
                    (answer) => ({ answer }),
                    (error: unknown) => ({ error })
                )
                await until(() => fs.existsSync(signal))
                fs.writeFileSync(data, paint('red'))
                const outcome = await pending
                assert.ok(
                    'error' in outcome && changed(outcome.error),
                    `refused, not ${'answer' in outcome ? JSON.stringify(cssOf(outcome.answer.results.classify)) : String(outcome.error)}`
                )
                // Its own read of the save, or, when the host replaced that child before its reads could be read
                // (the undo changed a file it read), the host's answer that no state is loaded any more.
                assert.match(
                    causeOf(outcome.error),
                    /paint\.txt changed|respawned since the state loaded/u
                )
                assert.equal(session.current().revision, first.revision)
                await session.apply({
                    changes: [{ kind: 'update', file: data }],
                })
                assert.match(
                    cssOf((await classify()).results.classify)[0] ?? '',
                    /text-decoration-color: red/u
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test('a malformed save, undone while a respawned child fails on it: the refusal with its cause, never the raw host error', async () => {
            const signal = path.join(
                fs.mkdtempSync(path.join(os.tmpdir(), 'tx-signal-')),
                'read'
            )
            const root = fs.realpathSync(
                edgeProject(edge, {
                    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
                    'src/styles.css':
                        '@import "tailwindcss";\n@plugin "./plugin.mjs";\n',
                    'src/plugin.mjs': holding(signal),
                    'src/paint.txt': paint('red'),
                    'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ textDecorationColor: 'ink-x-[1]' })\n`,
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
                        candidates: ['ink-x-[1]'],
                    })
                const first = await classify()
                const data = path.join(root, 'src/paint.txt')
                fs.writeFileSync(data, '{')
                const pending = classify().then(
                    (answer) => ({ answer }),
                    (error: unknown) => ({ error })
                )
                await until(() => fs.existsSync(signal))
                fs.writeFileSync(data, paint('red'))
                const outcome = await pending
                assert.ok(
                    'error' in outcome && changed(outcome.error),
                    `refused, not ${'answer' in outcome ? JSON.stringify(cssOf(outcome.answer.results.classify)) : String(outcome.error)}`
                )
                assert.match(causeOf(outcome.error), /JSON/u)
                assert.equal(session.current().revision, first.revision)
                await session.apply({
                    changes: [{ kind: 'update', file: data }],
                })
                assert.match(
                    cssOf((await classify()).results.classify)[0] ?? '',
                    /text-decoration-color: red/u
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test("one plugin two entries load, caching a file it reads while a class compiles: either entry's query refuses its save", async () => {
            const root = fs.realpathSync(edgeProject(edge, SHARED_PLUGIN))
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            try {
                await session.start()
                const classify = (entry: string) =>
                    session.candidates(entry, {
                        kinds: ['classify'],
                        candidates: ['ink-x-[1]'],
                    })
                for (const entry of ['alpha', 'beta'])
                    assert.match(
                        cssOf((await classify(entry)).results.classify)[0] ??
                            '',
                        /text-decoration-color: red/u
                    )
                const data = path.join(root, 'palette.json')
                fs.writeFileSync(data, paint('blue'))
                for (const entry of ['beta', 'alpha']) {
                    const outcome = await classify(entry).then(
                        (answer) => ({ answer }),
                        (error: unknown) => ({ error })
                    )
                    assert.ok(
                        'error' in outcome && changedOf(entry)(outcome.error),
                        `${entry} refused, not ${'answer' in outcome ? JSON.stringify(cssOf(outcome.answer.results.classify)) : String(outcome.error)}`
                    )
                    assert.match(causeOf(outcome.error), /palette\.json/u)
                }
                await session.apply({
                    changes: [{ kind: 'update', file: data }],
                })
                for (const entry of ['alpha', 'beta'])
                    assert.match(
                        cssOf((await classify(entry)).results.classify)[0] ??
                            '',
                        /text-decoration-color: blue/u
                    )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test("a file one entry's plugin reads when it loads and another's reads while a class compiles: the second refuses its save, and its apply rebuilds both", async () => {
            const root = fs.realpathSync(edgeProject(edge, MIXED_READS))
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            try {
                await session.start()
                const classify = () =>
                    session.candidates('beta', {
                        kinds: ['classify'],
                        candidates: ['ink-x-[1]'],
                    })
                assert.match(
                    cssOf((await classify()).results.classify)[0] ?? '',
                    /text-decoration-color: red/u
                )
                const data = path.join(root, 'palette.json')
                fs.writeFileSync(data, paint('blue'))
                const outcome = await classify().then(
                    (answer) => ({ answer }),
                    (error: unknown) => ({ error })
                )
                assert.ok(
                    'error' in outcome && changedOf('beta')(outcome.error),
                    `refused, not ${'answer' in outcome ? JSON.stringify(cssOf(outcome.answer.results.classify)) : String(outcome.error)}`
                )
                assert.match(causeOf(outcome.error), /palette\.json/u)
                await session.apply({
                    changes: [{ kind: 'update', file: data }],
                })
                // The apply runs beta too: its build read the file, though alpha's load knows it.
                for (const entry of ['alpha', 'beta'])
                    assert.match(
                        session.current().entries.get(entry)!.artifacts.css,
                        /text-decoration-color: blue/u,
                        `${entry}'s committed CSS`
                    )
                assert.match(
                    cssOf((await classify()).results.classify)[0] ?? '',
                    /text-decoration-color: blue/u
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test("one entry's plugin reads (a variable when it loads, a file while a class compiles): the other entry answers after their apply", async () => {
            const root = fs.realpathSync(edgeProject(edge, PRIVATE_READS))
            process.env[ALPHA_TONE] = 'red'
            const session = createDevelopmentBuildSession({
                rootDirectory: root,
                config: { kind: 'file', file: 'tx.config.ts' },
            })
            try {
                await session.start()
                const classify = async (entry: string, candidate: string) =>
                    cssOf(
                        (
                            await session.candidates(entry, {
                                kinds: ['classify'],
                                candidates: [candidate],
                            })
                        ).results.classify
                    )[0] ?? ''
                const beta = await classify('beta', 'p-4')
                assert.match(beta, /padding/u)
                const kept = session.current().entries.get('beta')!.digest
                process.env[ALPHA_TONE] = 'blue'
                const data = path.join(root, 'alpha.json')
                const css = path.join(root, 'alpha.css')
                fs.writeFileSync(data, paint('blue'))
                fs.writeFileSync(css, `${ALPHA_CSS}/* edited */\n`)
                await session.apply({
                    changes: [
                        { kind: 'update', file: data },
                        { kind: 'update', file: css },
                    ],
                })
                assert.equal(
                    session.current().entries.get('beta')!.digest,
                    kept,
                    'the apply kept beta'
                )
                assert.equal(
                    await classify('beta', 'p-4'),
                    beta,
                    "beta answers: alpha's plugin reads are not its own"
                )
                const alpha = await classify('alpha', 'ink-x-[1]')
                assert.match(alpha, /text-decoration-color: blue/u)
                assert.match(alpha, /outline-color: blue/u)
            } finally {
                delete process.env[ALPHA_TONE]
                await session.dispose()
            }
        }, 240_000)
    })
