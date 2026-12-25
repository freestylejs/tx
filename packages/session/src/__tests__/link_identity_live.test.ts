/**
 * Live tier: a symbolic link and its target are one file for an `apply`, a proposal and a candidate query (architecture §8;
 * session reference D, F), on both Tailwind edges. A plugin whose link points elsewhere since the commit loads another
 * state: a query of the kept entry is refused, never answered from the new target, and the next apply, whatever it names,
 * rebuilds the entry. Two entries whose stylesheets are a file and a link to it both rebuild when an update names either;
 * and a proposal of that update previews what its `apply` commits, revision included, also when one batch names the file
 * under both names; one another entry imports through a link is refused. A path that becomes a link while its entry is
 * kept, and plugin links swapped, are seen.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import type { TxProposal } from '../api/contracts.ts'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

/** Entries `<id>: <stylesheet>`, each sourced from `<id>.ts` alone. */
const configOf = (entries: Record<string, string>) =>
    `export default { entries: {\n${Object.entries(entries)
        .map(
            ([id, css]) =>
                `    ${id}: { css: './${css}', include: ['./${id}.ts'], output: './dist/${id}.css' },\n`
        )
        .join('')}} }\n`

const pluginCss = (plugin: string) =>
    `@import "tailwindcss";\n@plugin "./${plugin}";\n`

/** A plugin whose arbitrary-only `ink-x` is `color`. */
const inkOf = (color: string) =>
    `export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': '${color}' }) }, { values: {} }) } }\n`

const gammaOf = (color: string) =>
    `export default { handler({ addUtilities }) { addUtilities({ '.ink-g': { 'text-decoration-color': '${color}' } }) } }\n`

/** Beta's plugin is `current.mjs`, a link to `red.mjs`; `blue.mjs` waits beside it; gamma has its own plugin. */
const PLUGIN_LINK = {
    'tx.config.ts': configOf({ beta: 'beta.css', gamma: 'gamma.css' }),
    'beta.css': pluginCss('current.mjs'),
    'gamma.css': pluginCss('gamma.mjs'),
    'red.mjs': inkOf('red'),
    'blue.mjs': inkOf('blue'),
    'gamma.mjs': gammaOf('red'),
    'beta.ts': 'export const className = "ink-x-[1]"\n',
    'gamma.ts': 'export const className = "ink-g"\n',
}

const sheet = (color: string) =>
    `@import "tailwindcss";\n@utility palette-witness { color: ${color}; }\n`

/** Alpha's stylesheet is `styles.css`; beta's is `styles-link.css`, a link to it. */
const SHEET_LINK = {
    'tx.config.ts': configOf({ alpha: 'styles.css', beta: 'styles-link.css' }),
    'styles.css': sheet('red'),
    'alpha.ts': 'export const className = "palette-witness"\n',
    'beta.ts': 'export const className = "palette-witness"\n',
}

const paint = (color: string) => `{ "color": "${color}" }\n`

/** A plugin whose arbitrary-only `ink-x` reads the color in `file` each time a class compiles. */
const matcherReading = (file: string) => `import fs from 'node:fs'
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': JSON.parse(fs.readFileSync(new URL('./${file}', import.meta.url), 'utf8')).color }) }, { values: {} }) } }
`

/** Alpha reads `palette-b.json`, beta its own regular `palette-current.json`, both while `ink-x` compiles. */
const BECOMES_LINK = {
    'tx.config.ts': configOf({ alpha: 'alpha.css', beta: 'beta.css' }),
    'alpha.css': pluginCss('alpha.mjs'),
    'beta.css': pluginCss('beta.mjs'),
    'alpha.mjs': matcherReading('palette-b.json'),
    'beta.mjs': matcherReading('palette-current.json'),
    'palette-b.json': paint('red'),
    'palette-current.json': paint('red'),
    'alpha.ts': 'export const className = "ink-x-[1]"\n',
    'beta.ts': 'export const className = "ink-x-[1]"\n',
}

/** Alpha builds `styles.css`; beta's own entry imports `styles-link.css`, a link to it. */
const IMPORTED_LINK = {
    'tx.config.ts': configOf({ alpha: 'styles.css', beta: 'beta.css' }),
    'styles.css': sheet('red'),
    'beta.css': '@import "./styles-link.css";\n',
    'alpha.ts': 'export const className = "palette-witness"\n',
    'beta.ts': 'export const className = "palette-witness"\n',
}

/** A plugin taking its utility's name from the `@plugin` block's `root`, of color `color`. */
const rootedOf = (color: string) =>
    `const plugin = (options) => ({ handler({ matchUtilities }) { matchUtilities({ [options.root]: () => ({ 'text-decoration-color': '${color}' }) }, { values: {} }) } })
plugin.__isOptionsFunction = true
export default plugin
`

/** Beta binds `ink-x` through `first.mjs` (a link to `red.mjs`) and `ink-y` through `second.mjs` (to `blue.mjs`). */
const SWAPPED = {
    'tx.config.ts': configOf({ beta: 'beta.css', gamma: 'gamma.css' }),
    'beta.css':
        '@import "tailwindcss";\n@plugin "./first.mjs" { root: ink-x; }\n@plugin "./second.mjs" { root: ink-y; }\n',
    'gamma.css': pluginCss('gamma.mjs'),
    'red.mjs': rootedOf('red'),
    'blue.mjs': rootedOf('blue'),
    'gamma.mjs': gammaOf('red'),
    'beta.ts': 'export const className = "ink-x-[1]"\n',
    'gamma.ts': 'export const className = "ink-g"\n',
}

/** Points the link `name` at `target`, replacing it in one rename. */
function retarget(root: string, name: string, target: string): void {
    const next = path.join(root, `${name}.next`)
    fs.symlinkSync(target, next)
    fs.renameSync(next, path.join(root, name))
}

function sessionOf(root: string) {
    const session = createDevelopmentBuildSession({
        rootDirectory: root,
        config: { kind: 'file', file: 'tx.config.ts' },
    })
    const classify = async (entry: string, candidate: string) =>
        (
            await session.candidates(entry, {
                kinds: ['classify'],
                candidates: [candidate],
            })
        ).results.classify[0]?.css ?? ''
    const colors = (css: (entry: string) => string, ...entries: string[]) =>
        entries.map(
            (entry) =>
                /\.palette-witness\s*\{\s*color:\s*(\w+)/u.exec(
                    css(entry)
                )?.[1] ?? ''
        )
    const committed = (entry: string) =>
        session.current().entries.get(entry)!.artifacts.css
    return { session, classify, colors, committed }
}

for (const edge of EDGES)
    describe(`a link and its target are one file on Tailwind ${edge}`, () => {
        test('a kept entry whose plugin link points elsewhere since is refused, never answered from the new target; the next apply rebuilds it', async () => {
            const root = fs.realpathSync(edgeProject(edge, PLUGIN_LINK))
            fs.symlinkSync('red.mjs', path.join(root, 'current.mjs'))
            const { session, classify, committed } = sessionOf(root)
            try {
                await session.start()
                assert.match(
                    await classify('beta', 'ink-x-[1]'),
                    /text-decoration-color: red/u
                )
                retarget(root, 'current.mjs', 'blue.mjs')
                /** Beta's query is refused for the link it read its plugin through, never answered blue. */
                const refused = async (when: string) => {
                    const outcome = await classify('beta', 'ink-x-[1]').then(
                        (css) => ({ css }),
                        (error: unknown) => ({ error })
                    )
                    const refusal = 'error' in outcome ? outcome.error : null
                    assert.ok(
                        refusal instanceof TxError &&
                            refusal.diagnostic.code === 'TX0001',
                        `${when}: refused, not ${'css' in outcome ? outcome.css : String(refusal)}`
                    )
                    assert.match(
                        String(refusal.diagnostic.details?.['cause']),
                        /current\.mjs changed/u,
                        when
                    )
                }
                await refused('the link retargeted')
                // Back to red, another entry's plugin edit respawns the host and keeps beta; then the link moves.
                retarget(root, 'current.mjs', 'red.mjs')
                const gamma = path.join(root, 'gamma.mjs')
                const digest = session.current().entries.get('beta')!.digest
                fs.writeFileSync(gamma, gammaOf('blue'))
                await session.apply({
                    changes: [{ kind: 'update', file: gamma }],
                })
                assert.equal(
                    session.current().entries.get('beta')!.digest,
                    digest
                )
                retarget(root, 'current.mjs', 'blue.mjs')
                await refused('after the host respawned')
                // The next apply, naming gamma alone, finds beta's link read changed and rebuilds it.
                fs.writeFileSync(gamma, gammaOf('red'))
                await session.apply({
                    changes: [{ kind: 'update', file: gamma }],
                })
                assert.match(committed('beta'), /text-decoration-color: blue/u)
                assert.match(
                    await classify('beta', 'ink-x-[1]'),
                    /text-decoration-color: blue/u
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test('two entries whose stylesheets are a file and a link to it both rebuild when an update names the link', async () => {
            const root = fs.realpathSync(edgeProject(edge, SHEET_LINK))
            fs.symlinkSync('styles.css', path.join(root, 'styles-link.css'))
            const { session, classify, colors, committed } = sessionOf(root)
            try {
                await session.start()
                assert.deepEqual(colors(committed, 'alpha', 'beta'), [
                    'red',
                    'red',
                ])
                await session.apply({
                    changes: [
                        {
                            kind: 'update',
                            file: path.join(root, 'styles-link.css'),
                            source: sheet('blue'),
                        },
                    ],
                })
                assert.deepEqual(colors(committed, 'alpha', 'beta'), [
                    'blue',
                    'blue',
                ])
                for (const entry of ['alpha', 'beta'])
                    assert.match(
                        await classify(entry, 'palette-witness'),
                        /color: blue/u,
                        entry
                    )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test('a proposal naming the file previews the linked entry as its apply commits it, revision included', async () => {
            const root = fs.realpathSync(edgeProject(edge, SHEET_LINK))
            fs.symlinkSync('styles.css', path.join(root, 'styles-link.css'))
            const { session, colors, committed } = sessionOf(root)
            try {
                await session.start()
                const batch = {
                    changes: [
                        {
                            kind: 'update' as const,
                            file: path.join(root, 'styles.css'),
                            source: sheet('blue'),
                        },
                    ],
                }
                const proposal: TxProposal = await session.propose(batch)
                assert.equal(
                    proposal.kind,
                    'proposed',
                    JSON.stringify(proposal)
                )
                const preview = proposal as Extract<
                    TxProposal,
                    { kind: 'proposed' }
                >
                assert.deepEqual(
                    colors((entry) => preview.css(entry), 'alpha', 'beta'),
                    ['blue', 'blue']
                )
                assert.deepEqual(colors(committed, 'alpha', 'beta'), [
                    'red',
                    'red',
                ])
                await session.apply(batch)
                assert.deepEqual(colors(committed, 'alpha', 'beta'), [
                    'blue',
                    'blue',
                ])
                assert.equal(session.current().revision, preview.revision)
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test('a batch naming the file through the link, then by itself, reads as its last update, as apply writes it', async () => {
            const root = fs.realpathSync(edgeProject(edge, SHEET_LINK))
            fs.symlinkSync('styles.css', path.join(root, 'styles-link.css'))
            const { session, colors, committed } = sessionOf(root)
            try {
                await session.start()
                const before = session.current().revision
                const batch = {
                    changes: [
                        {
                            kind: 'update' as const,
                            file: path.join(root, 'styles-link.css'),
                            source: sheet('blue'),
                        },
                        {
                            kind: 'update' as const,
                            file: path.join(root, 'styles.css'),
                            source: sheet('red'),
                        },
                    ],
                }
                const proposal: TxProposal = await session.propose(batch)
                assert.equal(
                    proposal.kind,
                    'unchanged',
                    proposal.kind === 'proposed'
                        ? `previewed ${colors((entry) => proposal.css(entry), 'alpha', 'beta').join(', ')}`
                        : JSON.stringify(proposal)
                )
                await session.apply(batch)
                assert.deepEqual(colors(committed, 'alpha', 'beta'), [
                    'red',
                    'red',
                ])
                assert.equal(session.current().revision, before)
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test('a path an entry read that becomes a link while the entry is kept: an apply of the new target rebuilds it', async () => {
            const root = fs.realpathSync(edgeProject(edge, BECOMES_LINK))
            const { session, classify, committed } = sessionOf(root)
            try {
                await session.start()
                // An alpha-only apply keeps beta, judging its paths while palette-current.json is a regular file.
                const alphaCss = path.join(root, 'alpha.css')
                fs.writeFileSync(
                    alphaCss,
                    `${pluginCss('alpha.mjs')}/* edited */\n`
                )
                await session.apply({
                    changes: [{ kind: 'update', file: alphaCss }],
                })
                retarget(root, 'palette-current.json', 'palette-b.json')
                const target = path.join(root, 'palette-b.json')
                fs.writeFileSync(target, paint('blue'))
                await session.apply({
                    changes: [{ kind: 'update', file: target }],
                })
                for (const entry of ['alpha', 'beta'])
                    assert.match(
                        committed(entry),
                        /text-decoration-color: blue/u,
                        `${entry}'s committed CSS`
                    )
                assert.match(
                    await classify('beta', 'ink-x-[1]'),
                    /text-decoration-color: blue/u
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test("a proposal of an entry's stylesheet that another entry imports through a link is refused", async () => {
            const root = fs.realpathSync(edgeProject(edge, IMPORTED_LINK))
            fs.symlinkSync('styles.css', path.join(root, 'styles-link.css'))
            const { session } = sessionOf(root)
            try {
                await session.start()
                const proposal: TxProposal = await session.propose({
                    changes: [
                        {
                            kind: 'update',
                            file: path.join(root, 'styles.css'),
                            source: sheet('blue'),
                        },
                    ],
                })
                assert.equal(proposal.kind, 'rejected', proposal.kind)
                assert.ok(
                    proposal.kind === 'rejected' &&
                        proposal.diagnostics.some(
                            (diagnostic) =>
                                diagnostic.code === 'TX0004' &&
                                diagnostic.message.includes('styles.css')
                        ),
                    JSON.stringify(proposal)
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test('two plugin links swapped since the commit are refused for the kept entry, never answered as swapped; the next apply rebuilds it', async () => {
            const root = fs.realpathSync(edgeProject(edge, SWAPPED))
            fs.symlinkSync('red.mjs', path.join(root, 'first.mjs'))
            fs.symlinkSync('blue.mjs', path.join(root, 'second.mjs'))
            const { session, classify, committed } = sessionOf(root)
            try {
                await session.start()
                assert.match(committed('beta'), /text-decoration-color: red/u)
                // Another entry's plugin edit respawns the host and keeps beta; then the two links swap.
                const gamma = path.join(root, 'gamma.mjs')
                const digest = session.current().entries.get('beta')!.digest
                fs.writeFileSync(gamma, gammaOf('blue'))
                await session.apply({
                    changes: [{ kind: 'update', file: gamma }],
                })
                assert.equal(
                    session.current().entries.get('beta')!.digest,
                    digest
                )
                retarget(root, 'first.mjs', 'blue.mjs')
                retarget(root, 'second.mjs', 'red.mjs')
                const outcome = await classify('beta', 'ink-x-[1]').then(
                    (css) => ({ css }),
                    (error: unknown) => ({ error })
                )
                const refusal = 'error' in outcome ? outcome.error : null
                assert.ok(
                    refusal instanceof TxError &&
                        refusal.diagnostic.code === 'TX0001',
                    `refused, not ${'css' in outcome ? outcome.css : String(refusal)}`
                )
                assert.match(
                    String(refusal.diagnostic.details?.['cause']),
                    /(first|second)\.mjs changed/u
                )
                // The next apply, naming gamma alone, finds beta's link reads changed and rebuilds it swapped.
                fs.writeFileSync(gamma, gammaOf('red'))
                await session.apply({
                    changes: [{ kind: 'update', file: gamma }],
                })
                assert.match(committed('beta'), /text-decoration-color: blue/u)
                assert.match(
                    await classify('beta', 'ink-x-[1]'),
                    /text-decoration-color: blue/u
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)
    })
