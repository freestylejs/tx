/**
 * Live tier: a relative import's binding is part of what a state read (architecture §6 reload; session reference F), on both
 * Tailwind edges. A kept entry whose plugin now resolves elsewhere is refused, never answered from the other module,
 * and the next apply, whatever it names, rebuilds it: a theme link switched between plugin wrappers of the same bytes
 * whose `./palette.mjs` differ; a linked `tone.json` an extensionless `require('./tone')` found, pointed elsewhere;
 * a `palette.js` created beside the `palette.json` that `require('./palette')` found; the linked `main` of a directory
 * `require('./theme')` found (its manifest with a byte-order mark too), pointed elsewhere; a `package.json` created
 * in a directory found by its index; and a link cycle Node passed over, replaced by a file. An unused index beside a
 * directory's chosen `main` changes nothing; a theme link switched while a source proposal builds settles it moved,
 * and so do a variable its plugin read, and a link or a probe a matcher first read while the proposed class compiled,
 * changed meanwhile. And a stylesheet saved while its state loaded is read again at the next apply, whatever that
 * names.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'
import { Session } from '../session.ts'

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

const gammaOf = (color: string) =>
    `export default { handler({ addUtilities }) { addUtilities({ '.ink-g': { 'text-decoration-color': '${color}' } }) } }\n`

/** Beta's arbitrary-only `ink-x` is `color`, an expression of the plugin module; gamma has its own plugin. */
const inkOf = (color: string, header = '') =>
    `${header}export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': ${color} }) }, { values: {} }) } }\n`

const withGamma = (files: Record<string, string>) => ({
    'tx.config.ts': configOf({ beta: 'beta.css', gamma: 'gamma.css' }),
    'gamma.css': pluginCss('gamma.mjs'),
    'gamma.mjs': gammaOf('red'),
    'beta.ts': 'export const className = "ink-x-[1]"\n',
    'gamma.ts': 'export const className = "ink-g"\n',
    ...files,
})

/** One plugin wrapper, the same bytes in every theme: its color is its own directory's `palette.mjs`. */
const WRAPPER = inkOf('color', "import color from './palette.mjs'\n")

const REQUIRING = (name: string) =>
    inkOf(
        `require('./${name}').color`,
        "import { createRequire } from 'node:module'\nconst require = createRequire(import.meta.url)\n"
    )

const paint = (color: string) => `{ "color": "${color}" }\n`

/** Points the link `name` at `target`, replacing it in one rename. */
function retarget(root: string, name: string, target: string): void {
    const next = path.join(root, `${name}.next`)
    fs.symlinkSync(target, next)
    fs.renameSync(next, path.join(root, name))
}

interface Moved {
    /** The project files, beside gamma's. */
    readonly files: Record<string, string>
    /** Links made before the session starts: `[name, target]`. */
    readonly links: readonly (readonly [string, string])[]
    /** What changes on the disk while beta is kept, no event naming it. */
    readonly change: (root: string) => void
    /** The read the refusal names. */
    readonly cause: RegExp
}

const MOVED: Record<string, Moved> = {
    'a theme link switched between plugin wrappers of the same bytes': {
        files: {
            'beta.css': pluginCss('active.mjs'),
            'themes/red/plugin.mjs': WRAPPER,
            'themes/red/palette.mjs': "export default 'red'\n",
            'themes/blue/plugin.mjs': WRAPPER,
            'themes/blue/palette.mjs': "export default 'blue'\n",
        },
        links: [['active.mjs', 'themes/red/plugin.mjs']],
        change: (root) =>
            retarget(root, 'active.mjs', 'themes/blue/plugin.mjs'),
        cause: /active\.mjs changed/u,
    },
    "the linked tone.json an extensionless require('./tone') found, pointed elsewhere":
        {
            files: {
                'beta.css': pluginCss('tone-reader.mjs'),
                'tone-reader.mjs': REQUIRING('tone'),
                'red.json': paint('red'),
                'blue.json': paint('blue'),
            },
            links: [['tone.json', 'red.json']],
            change: (root) => retarget(root, 'tone.json', 'blue.json'),
            cause: /tone\.json changed/u,
        },
    "a palette.js created beside the palette.json require('./palette') found": {
        files: {
            'beta.css': pluginCss('palette-reader.mjs'),
            'palette-reader.mjs': REQUIRING('palette'),
            'palette.json': paint('red'),
        },
        links: [],
        change: (root) =>
            fs.writeFileSync(
                path.join(root, 'palette.js'),
                "module.exports = { color: 'blue' }\n"
            ),
        cause: /palette\.js changed/u,
    },
    "the linked main of the directory require('./theme') found, pointed elsewhere":
        {
            files: {
                'beta.css': pluginCss('theme-reader.mjs'),
                'theme-reader.mjs': REQUIRING('theme'),
                'theme/package.json': '{ "main": "./current.json" }\n',
                'theme/red.json': paint('red'),
                'theme/blue.json': paint('blue'),
            },
            links: [['theme/current.json', 'red.json']],
            change: (root) => retarget(root, 'theme/current.json', 'blue.json'),
            cause: /theme\/current\.json changed/u,
        },
    'the linked main of a directory whose package.json starts with a byte-order mark, pointed elsewhere':
        {
            files: {
                'beta.css': pluginCss('theme-reader.mjs'),
                'theme-reader.mjs': REQUIRING('theme'),
                'theme/package.json': '\uFEFF{ "main": "./current.json" }\n',
                'theme/index.json': paint('red'),
                'theme/red.json': paint('red'),
                'theme/blue.json': paint('blue'),
            },
            links: [['theme/current.json', 'red.json']],
            change: (root) => retarget(root, 'theme/current.json', 'blue.json'),
            cause: /theme\/current\.json changed/u,
        },
    "a package.json created in the directory require('./theme') found by its index, naming another main":
        {
            files: {
                'beta.css': pluginCss('theme-reader.mjs'),
                'theme-reader.mjs': REQUIRING('theme'),
                'theme/index.json': paint('red'),
                'theme/blue.json': paint('blue'),
            },
            links: [],
            change: (root) =>
                fs.writeFileSync(
                    path.join(root, 'theme', 'package.json'),
                    '{ "main": "./blue.json" }\n'
                ),
            cause: /theme\/package\.json changed/u,
        },
    "a link cycle Node passed over for require('./palette'), replaced by a palette.js":
        {
            files: {
                'beta.css': pluginCss('palette-reader.mjs'),
                'palette-reader.mjs': REQUIRING('palette'),
                'palette.json': paint('red'),
            },
            links: [
                ['palette.js', 'palette.cycle'],
                ['palette.cycle', 'palette.js'],
            ],
            change: (root) => {
                fs.rmSync(path.join(root, 'palette.js'))
                fs.writeFileSync(
                    path.join(root, 'palette.js'),
                    "module.exports = { color: 'blue' }\n"
                )
            },
            cause: /palette\.js changed/u,
        },
}

/** Beta's arbitrary-only `ink-x` is red, and `color` for `ink-x-[2]` alone: what it reads then, it first reads then. */
const lazyInk = (color: string, header: string) =>
    `${header}export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': (value) => ({ 'text-decoration-color': value === '2' ? ${color} : 'red' }) }, { values: {} }) } }\n`

const THEME = 'TX_PROPOSAL_THEME'

interface During {
    readonly plugin: string
    readonly files: Record<string, string>
    readonly links: readonly (readonly [string, string])[]
    /** What changes while the proposal builds (in its `afterBuild`). */
    readonly change: (root: string) => void
}

const DURING: Record<string, During> = {
    'a variable the plugin read while it loaded, changed': {
        plugin: inkOf('theme', `const theme = process.env.${THEME} ?? 'red'\n`),
        files: {},
        links: [],
        change: () => {
            process.env[THEME] = 'blue'
        },
    },
    'a link the matcher first resolved while the proposed class compiled, pointed elsewhere':
        {
            plugin: lazyInk(
                "require('./tone').color",
                "import { createRequire } from 'node:module'\nconst require = createRequire(import.meta.url)\n"
            ),
            files: { 'red.json': paint('red'), 'blue.json': paint('blue') },
            links: [['tone.json', 'red.json']],
            change: (root) => retarget(root, 'tone.json', 'blue.json'),
        },
    'a probe the matcher first made while the proposed class compiled, created since':
        {
            plugin: lazyInk(
                "fs.existsSync(new URL('./palette.flag', import.meta.url)) ? 'blue' : 'red'",
                "import fs from 'node:fs'\n"
            ),
            files: {},
            links: [],
            change: (root) =>
                fs.writeFileSync(path.join(root, 'palette.flag'), ''),
        },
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
    const committed = (entry: string) =>
        session.current().entries.get(entry)!.artifacts.css
    const digest = (entry: string) =>
        session.current().entries.get(entry)!.digest
    return { session, classify, committed, digest }
}

const sheet = (color: string) =>
    `@import "tailwindcss";\n@plugin "./saver.mjs";\n@utility palette-witness { color: ${color}; }\n`

/** A plugin that, the first time it runs, saves the entry stylesheet blue: after Tailwind read it red. */
const SAVER = `import fs from 'node:fs'
let saved = false
export default { handler() { if (saved) return; saved = true; fs.writeFileSync(new URL('./app.css', import.meta.url), ${JSON.stringify(sheet('blue'))}) } }
`

for (const edge of EDGES)
    describe(`a relative import's binding is read on Tailwind ${edge}`, () => {
        for (const [how, moved] of Object.entries(MOVED))
            test(`${how}: a kept entry is refused, never answered from the other module; the next apply rebuilds it`, async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, withGamma(moved.files))
                )
                for (const [name, target] of moved.links)
                    fs.symlinkSync(target, path.join(root, name))
                const { session, classify, committed, digest } = sessionOf(root)
                try {
                    await session.start()
                    assert.match(
                        committed('beta'),
                        /text-decoration-color: red/u
                    )
                    // Another entry's plugin edit respawns the host and keeps beta; then beta's binding moves.
                    const gamma = path.join(root, 'gamma.mjs')
                    const kept = digest('beta')
                    fs.writeFileSync(gamma, gammaOf('blue'))
                    await session.apply({
                        changes: [{ kind: 'update', file: gamma }],
                    })
                    assert.equal(digest('beta'), kept)
                    moved.change(root)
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
                        moved.cause
                    )
                    // The next apply, naming gamma alone, finds beta's binding moved and rebuilds it.
                    fs.writeFileSync(gamma, gammaOf('red'))
                    await session.apply({
                        changes: [{ kind: 'update', file: gamma }],
                    })
                    assert.match(
                        committed('beta'),
                        /text-decoration-color: blue/u
                    )
                    assert.match(
                        await classify('beta', 'ink-x-[1]'),
                        /text-decoration-color: blue/u
                    )
                } finally {
                    await session.dispose()
                }
            }, 240_000)

        test("an unused index generated beside the main a directory's manifest chose: the kept entry answers as committed", async () => {
            const root = fs.realpathSync(
                edgeProject(
                    edge,
                    withGamma({
                        'beta.css': pluginCss('theme-reader.mjs'),
                        'theme-reader.mjs': REQUIRING('theme'),
                        'theme/package.json': '{ "main": "./red.json" }\n',
                        'theme/red.json': paint('red'),
                    })
                )
            )
            const { session, classify, digest } = sessionOf(root)
            try {
                await session.start()
                const gamma = path.join(root, 'gamma.mjs')
                const kept = digest('beta')
                fs.writeFileSync(gamma, gammaOf('blue'))
                await session.apply({
                    changes: [{ kind: 'update', file: gamma }],
                })
                assert.equal(digest('beta'), kept)
                fs.writeFileSync(
                    path.join(root, 'theme', 'index.js'),
                    "module.exports = { color: 'blue' }\n"
                )
                assert.match(
                    await classify('beta', 'ink-x-[1]'),
                    /text-decoration-color: red/u
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        test('a theme link switched while a source proposal builds settles it moved, never a preview from the old theme', async () => {
            const root = fs.realpathSync(
                edgeProject(edge, {
                    'tx.config.ts': configOf({ beta: 'beta.css' }),
                    'beta.css': pluginCss('active.mjs'),
                    'themes/red/plugin.mjs': WRAPPER,
                    'themes/red/palette.mjs': "export default 'red'\n",
                    'themes/blue/plugin.mjs': WRAPPER,
                    'themes/blue/palette.mjs': "export default 'blue'\n",
                    'beta.ts': 'export const className = "ink-x-[1]"\n',
                })
            )
            fs.symlinkSync(
                'themes/red/plugin.mjs',
                path.join(root, 'active.mjs')
            )
            let move: (() => void) | null = null
            const session = await Session.start({
                root,
                css: 'served',
                proposalFaults: {
                    afterBuild: async () => {
                        move?.()
                        move = null
                    },
                },
            })
            try {
                await session.apply([])
                const overlay = new Map([
                    [
                        path.join(root, 'beta.ts'),
                        'export const className = "ink-x-[2]"\n',
                    ],
                ])
                assert.equal(
                    (await session.propose(overlay)).outcome.kind,
                    'built'
                )
                move = () =>
                    retarget(root, 'active.mjs', 'themes/blue/plugin.mjs')
                assert.equal(
                    (await session.propose(overlay)).outcome.kind,
                    'moved'
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)

        for (const [how, during] of Object.entries(DURING))
            test(`${how}: a source proposal settles moved, never a preview from what it read before; the next one builds`, async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, {
                        'tx.config.ts': configOf({ beta: 'beta.css' }),
                        'beta.css': pluginCss('ink.mjs'),
                        'ink.mjs': during.plugin,
                        'beta.ts': 'export const className = "ink-x-[1]"\n',
                        ...during.files,
                    })
                )
                for (const [name, target] of during.links)
                    fs.symlinkSync(target, path.join(root, name))
                let move: (() => void) | null = null
                const session = await Session.start({
                    root,
                    css: 'served',
                    proposalFaults: {
                        afterBuild: async () => {
                            move?.()
                            move = null
                        },
                    },
                })
                try {
                    await session.apply([])
                    const overlay = new Map([
                        [
                            path.join(root, 'beta.ts'),
                            'export const className = "ink-x-[2]"\n',
                        ],
                    ])
                    move = () => during.change(root)
                    assert.equal(
                        (await session.propose(overlay)).outcome.kind,
                        'moved'
                    )
                    assert.equal(
                        (await session.propose(overlay)).outcome.kind,
                        'built'
                    )
                } finally {
                    delete process.env[THEME]
                    await session.dispose()
                }
            }, 240_000)

        test('a stylesheet saved while its state loaded is read again at the next apply, whatever that names', async () => {
            const root = fs.realpathSync(
                edgeProject(edge, {
                    'tx.config.ts': configOf({ app: 'app.css' }),
                    'app.css': sheet('red'),
                    'saver.mjs': SAVER,
                    'app.ts': 'export const className = "palette-witness"\n',
                })
            )
            const { session, classify, committed } = sessionOf(root)
            try {
                await session.start()
                // Saved blue after Tailwind read it: the start commits what it read.
                assert.match(committed('app'), /color: red/u)
                assert.match(
                    fs.readFileSync(path.join(root, 'app.css'), 'utf8'),
                    /color: blue/u
                )
                const source = path.join(root, 'app.ts')
                fs.writeFileSync(
                    source,
                    'export const className = "palette-witness"\n// edited\n'
                )
                await session.apply({
                    changes: [{ kind: 'update', file: source }],
                })
                assert.match(
                    committed('app'),
                    /\.palette-witness\s*\{\s*color: blue/u
                )
                assert.match(
                    await classify('app', 'palette-witness'),
                    /color: blue/u
                )
            } finally {
                await session.dispose()
            }
        }, 240_000)
    })
