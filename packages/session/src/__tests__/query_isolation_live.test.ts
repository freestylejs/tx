/** Non-committing queries preserve the build pipeline and peek the store (session reference D, F). */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'
import { Session } from '../session.ts'
import { STORE_DIRECTORY } from '../store/knowledge_store.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const FILES = {
    'tx.config.ts': `export default { entries: {
        app: { css: './app.css', include: ['./app.ts'], output: './dist/app.css' },
        admin: { css: './admin.css', include: ['./admin.ts'], output: './dist/admin.css' },
    } }\n`,
    'app.css': '@import "tailwindcss";\n',
    'admin.css': '@import "tailwindcss";\n',
    'app.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ padding: 'p-4' })\n`,
    'admin.ts': `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ margin: 'm-2' })\n`,
}

/** Every store file's bytes and recency; set old dates so a touch is visible without a timer. */
function records(directory: string, age = false): Map<string, string> {
    const rows = new Map<string, string>()
    for (const name of fs.readdirSync(directory).sort()) {
        const file = path.join(directory, name)
        if (age) fs.utimesSync(file, 1, 1)
        rows.set(
            name,
            `${fs.statSync(file).mtimeMs}:${fs.readFileSync(file, 'utf8')}`
        )
    }
    return rows
}

for (const edge of EDGES)
    describe(
        `query isolation on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            for (const kind of [
                'candidates',
                'catalogue',
                'facts',
                'reachableCss',
                'diagnose',
                'inspection',
            ] as const)
                test(`${kind} leaves store bytes and recency and the committed revision untouched`, async () => {
                    const root = fs.realpathSync(edgeProject(edge, FILES))
                    const session = await Session.start({
                        root,
                        css: 'served',
                    })
                    try {
                        await session.apply([])
                        const committed = session.current
                        const css = session.css('app')
                        const directory = path.join(root, STORE_DIRECTORY)
                        const before = records(directory, true)
                        if (kind === 'candidates') {
                            const { validate: answer } =
                                await session.candidates(
                                    'app',
                                    ['validate'],
                                    ['p-4', 'p-7']
                                )
                            assert.ok(
                                answer.every((row) => row.valid && row.emits)
                            )
                        } else if (kind === 'facts') {
                            const { facts: answer } = await session.candidates(
                                'app',
                                ['facts'],
                                ['p-7']
                            )
                            assert.equal(answer[0]?.key, 'padding')
                        } else if (kind === 'catalogue') {
                            const answer = await session.catalogue('app')
                            assert.ok(answer.classes.includes('p-7'))
                            assert.ok(answer.variants.includes('hover'))
                        } else if (kind === 'reachableCss') {
                            assert.equal(
                                await session.reachableCss('app', ['app.ts']),
                                css
                            )
                        } else if (kind === 'inspection') {
                            assert.ok(
                                (await session.inspection())
                                    .styleIds()
                                    .includes('project:app.ts#s')
                            )
                        } else assert.deepEqual(await session.diagnose(), [])
                        const after = records(directory)
                        assert.deepEqual(
                            [...after.keys()],
                            [...before.keys()],
                            'a query creates or removes no store record'
                        )
                        assert.deepEqual(
                            [...before.keys()].filter(
                                (name) => before.get(name) !== after.get(name)
                            ),
                            [],
                            'a query does not rewrite or touch store records'
                        )
                        assert.equal(session.current, committed)
                        assert.equal(session.css('app'), css)
                    } finally {
                        await session.dispose()
                    }
                })

            test('a queued candidate query answers the revision committed before it runs', async () => {
                const root = fs.realpathSync(edgeProject(edge, FILES))
                const session = await Session.start({ root, css: 'served' })
                try {
                    await session.apply([])
                    const file = path.join(root, 'app.css')
                    fs.appendFileSync(
                        file,
                        '@utility new-query-class { color: red; }\n'
                    )
                    const applied = session.apply([{ file, kind: 'change' }])
                    const queried = session.candidates(
                        'app',
                        ['validate'],
                        ['new-query-class']
                    )
                    const [revision, answer] = await Promise.all([
                        applied,
                        queried,
                    ])
                    assert.equal(session.current, revision)
                    assert.ok(
                        answer.validate[0]?.valid && answer.validate[0].emits
                    )
                } finally {
                    await session.dispose()
                }
            })

            test('a public candidate query waits for the earlier accepted source-writing apply', async () => {
                const root = fs.realpathSync(edgeProject(edge, FILES))
                const session = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await session.start()
                    const file = path.join(root, 'app.css')
                    const source =
                        FILES['app.css'] +
                        '@utility public-query-class { color: red; }\n'
                    const applied = session.apply({
                        changes: [{ kind: 'update', file, source }],
                    })
                    const queried = session.candidates('app', {
                        kinds: ['validate'],
                        candidates: ['public-query-class'],
                    })
                    const [transition, answer] = await Promise.all([
                        applied,
                        queried,
                    ])
                    assert.equal(answer.revision, transition.snapshot.revision)
                    assert.ok(
                        answer.results.validate[0]?.valid &&
                            answer.results.validate[0].emits
                    )
                } finally {
                    await session.dispose()
                }
            })

            test('diagnose cannot replace an entry kept by an event in another entry', async () => {
                const root = fs.realpathSync(edgeProject(edge, FILES))
                const session = await Session.start({ root, css: 'served' })
                try {
                    const before = await session.apply([])
                    fs.writeFileSync(
                        path.join(root, 'app.ts'),
                        FILES['app.ts'].replace('p-4', 'p-7')
                    )
                    assert.deepEqual(await session.diagnose(), [])
                    const other = path.join(root, 'admin.ts')
                    fs.appendFileSync(other, '\nexport const adminOnly = 1\n')
                    const after = await session.apply([
                        { file: other, kind: 'change' },
                    ])
                    assert.ok(
                        after.entries.get('app') === before.entries.get('app'),
                        'diagnose changed the app entry kept by an admin-only event'
                    )
                } finally {
                    await session.dispose()
                }
            })

            test('public token candidate answers equal fresh loads, freeze their containers, and reject synchronously', async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, {
                        ...FILES,
                        'app.ts': `import { tx } from '@tailwind-x/core'
export const tokens = tx.defineTokens({ color: { querybrand: tx.token() } })
export const theme = tx.createTheme(tokens, { color: { querybrand: ['red', 'blue'] } })
export const style = tx.style({ backgroundColor: 'bg-querybrand' })
`,
                    })
                )
                const options = {
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                } as const
                const session = createDevelopmentBuildSession(options)
                const fresh = createDevelopmentBuildSession({
                    ...options,
                    cacheMode: 'bypass',
                })
                const query = {
                    kinds: ['validate'],
                    candidates: ['bg-querybrand'],
                } as const
                assert.throws(() => session.candidates('app', query), /TX0001/u)
                try {
                    await session.start()
                    await fresh.start()
                    const snapshot = session.current()
                    for (const kind of [
                        'validate',
                        'classify',
                        'order',
                        'facts',
                    ] as const) {
                        const input = {
                            kinds: [kind],
                            candidates: [
                                'bg-querybrand',
                                'p-4',
                                'md:hover:bg-querybrand',
                                'nope-x',
                            ],
                        }
                        const actual = await session.candidates('app', input)
                        const expected = await fresh.candidates('app', input)
                        assert.deepEqual(
                            actual.results[kind],
                            expected.results[kind],
                            kind
                        )
                        assert.equal(actual.revision, snapshot.revision)
                        assert.equal(
                            actual.resolvedStateDigest,
                            snapshot.entries.get('app')!.resolvedStateDigest
                        )
                        assert.ok(Object.isFrozen(actual))
                        assert.ok(Object.isFrozen(actual.results))
                        assert.ok(Object.isFrozen(actual.results[kind]))
                        await session.candidates('admin', {
                            kinds: [kind],
                            candidates: ['p-4'],
                        })
                    }
                    assert.throws(
                        () => session.candidates('missing', query),
                        /TX0001/u
                    )
                    for (const invalid of [
                        null,
                        { kinds: ['unknown'], candidates: [] },
                        { kinds: ['order'], candidates: [null] },
                        { kind: 'order', candidates: ['p-4'] },
                    ])
                        assert.throws(
                            () => session.candidates('app', invalid as never),
                            /TX0001/u
                        )
                    assert.equal(session.current(), snapshot)
                } finally {
                    await session.dispose()
                    await fresh.dispose()
                }
                assert.throws(() => session.candidates('app', query), /TX0001/u)
            })
        }
    )
