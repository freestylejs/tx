/**
 * Live tier: an `apply` rebuilds every entry whose state read a changed file or variable, and an entry it keeps keeps
 * answering (architecture §8, session reference F), on both Tailwind edges. A file read through a symbolic link is the same
 * file as its target: an apply naming the target rebuilds the entry that read the link, whether its plugin read it
 * while a class compiled or when it loaded. A read a newly loaded state has not made yet is no reason to refuse: a
 * kept entry whose shared plugin carried another entry's lazy read, or a module it required lazily, answers after its
 * host respawned. A variable a
 * shared helper read for another entry and changed since is a reason to run the entry again, not to keep it refusing.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const paint = (color: string) => `{ "color": "${color}" }\n`

/** Entries `alpha`, `beta`, … with `<id>.css`, sourced from `<id>.ts` alone. */
const configOf = (...ids: string[]) =>
    `export default { entries: {\n${ids
        .map(
            (id) =>
                `    ${id}: { css: './${id}.css', include: ['./${id}.ts'], output: './dist/${id}.css' },\n`
        )
        .join('')}} }\n`

const pluginCss = (plugin: string) =>
    `@import "tailwindcss";\n@plugin "./${plugin}";\n`

const usesOf = (key: string, value: string) =>
    `import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ ${key}: '${value}' })\n`

/** A plugin whose arbitrary-only `ink-x` reads the color in `file` each time a class compiles. */
const matcherReading = (file: string) => `import fs from 'node:fs'
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => ({ 'text-decoration-color': JSON.parse(fs.readFileSync(new URL('./${file}', import.meta.url), 'utf8')).color }) }, { values: {} }) } }
`

/**
 * Alpha's plugin reads `palette.json` while `ink-x` compiles; beta's reads `palette-link.json`, a symbolic link to it,
 * the same way; gamma's reads the link when it loads.
 */
const LINKED = {
    'tx.config.ts': configOf('alpha', 'beta', 'gamma'),
    'alpha.css': pluginCss('alpha.mjs'),
    'beta.css': pluginCss('beta.mjs'),
    'gamma.css': pluginCss('gamma.mjs'),
    'alpha.mjs': matcherReading('palette.json'),
    'beta.mjs': matcherReading('palette-link.json'),
    'gamma.mjs': `import fs from 'node:fs'
const palette = JSON.parse(fs.readFileSync(new URL('./palette-link.json', import.meta.url), 'utf8'))
export default { handler({ addUtilities }) { addUtilities({ '.ink-g': { 'text-decoration-color': palette.color } }) } }
`,
    'palette.json': paint('red'),
    'alpha.ts': usesOf('textDecorationColor', 'ink-x-[1]'),
    'beta.ts': usesOf('textDecorationColor', 'ink-x-[1]'),
    'gamma.ts': usesOf('textDecorationColor', 'ink-g'),
}

/** One plugin alpha and beta load, whose `ink-x` reads `palette.json` the first time a class compiles, and keeps it. */
const CACHING = `import fs from 'node:fs'
let palette
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => {
    palette ??= JSON.parse(fs.readFileSync(new URL('./palette.json', import.meta.url), 'utf8'))
    return { 'text-decoration-color': palette.color }
} }, { values: {} }) } }
`

/** The same plugin, which requires `palette.json` as a module the first time a class compiles. */
const REQUIRING = `import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
let palette
export default { handler({ matchUtilities }) { matchUtilities({ 'ink-x': () => {
    palette ??= require('./palette.json')
    return { 'text-decoration-color': palette.color }
} }, { values: {} }) } }
`

/** Alpha's class runs the shared plugin's matcher before beta loads it; beta uses none of it; gamma has its own plugin. */
const sharedLazy = (plugin: string) => ({
    'tx.config.ts': configOf('alpha', 'beta', 'gamma'),
    'alpha.css': pluginCss('plugin.mjs'),
    'beta.css': pluginCss('plugin.mjs'),
    'gamma.css': pluginCss('gamma.mjs'),
    'plugin.mjs': plugin,
    'gamma.mjs': `export default { handler({ addUtilities }) { addUtilities({ '.ink-g': { 'text-decoration-color': 'red' } }) } }\n`,
    'palette.json': paint('red'),
    'alpha.ts': usesOf('textDecorationColor', 'ink-x-[1]'),
    'beta.ts': usesOf('padding', 'p-4'),
    'gamma.ts': usesOf('textDecorationColor', 'ink-g'),
})

const ALPHA_TONE = 'TX_READ_IDENTITY_ALPHA_TONE'
const BETA_TONE = 'TX_READ_IDENTITY_BETA_TONE'

/** A plugin whose `<utility>` takes its color from `tone(variable)`, a helper module that keeps nothing. */
const toned = (utility: string, variable: string) =>
    `import { tone } from './tone.mjs'
export default { handler({ matchUtilities }) { matchUtilities({ '${utility}': () => ({ 'text-decoration-color': tone('${variable}') }) }, { values: {} }) } }
`

/** Alpha's and beta's own plugins share `tone.mjs`, which reads the variable each one names. */
const SHARED_HELPER = {
    'tx.config.ts': configOf('alpha', 'beta'),
    'alpha.css': pluginCss('alpha.mjs'),
    'beta.css': pluginCss('beta.mjs'),
    'tone.mjs':
        'export function tone(name) {\n    return process.env[name]\n}\n',
    'alpha.mjs': toned('ink-x', ALPHA_TONE),
    'beta.mjs': toned('ink-y', BETA_TONE),
    'alpha.ts': usesOf('textDecorationColor', 'ink-x-[1]'),
    'beta.ts': usesOf('textDecorationColor', 'ink-y-[1]'),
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
    const css = (entry: string) =>
        session.current().entries.get(entry)!.artifacts.css
    return { session, classify, css }
}

for (const edge of EDGES)
    describe(`read identity across entries on Tailwind ${edge}`, () => {
        test('an apply naming the target of a symbolic link rebuilds the entries that read the link', async () => {
            const root = fs.realpathSync(edgeProject(edge, LINKED))
            fs.symlinkSync('palette.json', path.join(root, 'palette-link.json'))
            const { session, classify, css } = sessionOf(root)
            try {
                await session.start()
                for (const entry of ['alpha', 'beta', 'gamma'])
                    assert.match(css(entry), /text-decoration-color: red/u)
                const data = path.join(root, 'palette.json')
                fs.writeFileSync(data, paint('blue'))
                await session.apply({
                    changes: [{ kind: 'update', file: data }],
                })
                for (const entry of ['alpha', 'beta', 'gamma'])
                    assert.match(
                        css(entry),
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

        for (const [how, shared] of [
            ['read', CACHING],
            ['required module', REQUIRING],
        ] as const)
            test(`a kept entry whose shared plugin carried another entry's lazy ${how} answers after its host respawned`, async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, sharedLazy(shared))
                )
                const { session, classify, css } = sessionOf(root)
                try {
                    await session.start()
                    const beta = await classify('beta', 'p-4')
                    assert.match(beta, /padding/u)
                    const kept = session.current().entries.get('beta')!.digest
                    const plugin = path.join(root, 'gamma.mjs')
                    fs.writeFileSync(
                        plugin,
                        `export default { handler({ addUtilities }) { addUtilities({ '.ink-g': { 'text-decoration-color': 'blue' } }) } }\n`
                    )
                    await session.apply({
                        changes: [{ kind: 'update', file: plugin }],
                    })
                    assert.match(css('gamma'), /text-decoration-color: blue/u)
                    assert.equal(
                        session.current().entries.get('beta')!.digest,
                        kept,
                        'the apply kept beta'
                    )
                    assert.equal(
                        await classify('beta', 'p-4'),
                        beta,
                        'beta answers in the respawned host, before any class needs the palette'
                    )
                    assert.match(
                        await classify('alpha', 'ink-x-[1]'),
                        /text-decoration-color: red/u
                    )
                } finally {
                    await session.dispose()
                }
            }, 240_000)

        test("a variable a shared helper read for another entry: that entry's apply runs the entry again, which answers", async () => {
            const root = fs.realpathSync(edgeProject(edge, SHARED_HELPER))
            process.env[ALPHA_TONE] = 'red'
            process.env[BETA_TONE] = 'red'
            const { session, classify, css } = sessionOf(root)
            try {
                await session.start()
                assert.match(
                    await classify('beta', 'ink-y-[1]'),
                    /text-decoration-color: red/u
                )
                process.env[ALPHA_TONE] = 'blue'
                const sheet = path.join(root, 'alpha.css')
                fs.writeFileSync(
                    sheet,
                    `${pluginCss('alpha.mjs')}/* edited */\n`
                )
                await session.apply({
                    changes: [{ kind: 'update', file: sheet }],
                })
                assert.match(css('alpha'), /text-decoration-color: blue/u)
                assert.match(css('beta'), /text-decoration-color: red/u)
                assert.match(
                    await classify('beta', 'ink-y-[1]'),
                    /text-decoration-color: red/u,
                    "beta answers its own variable's color"
                )
                assert.match(
                    await classify('alpha', 'ink-x-[1]'),
                    /text-decoration-color: blue/u
                )
            } finally {
                delete process.env[ALPHA_TONE]
                delete process.env[BETA_TONE]
                await session.dispose()
            }
        }, 240_000)
    })
