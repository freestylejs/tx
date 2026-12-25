/**
 * Live tier: a Vite dev server on an app that links a library through a workspace link (`node_modules/@acme/kit` →
 * the library's own directory, outside the app's root), on both edges, with Vite's HMR on and off. The library is
 * packaged again by a one-shot `tx package` in a process of its own, as a developer rebuilds it; nothing emits a
 * watcher event by hand. The served entry CSS takes the new release's class and theme value with no restart: the
 * host registers the session's watch plan on Vite's watcher (session reference §14 Live).
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Edge, edgeProject, linkPackage } from '@tailwind-x/testkit'
import { createServer, defaultClientConditions, type InlineConfig } from 'vite'
import { describe, test } from 'vitest'
import { tx } from '../vite/index.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const here = path.dirname(fileURLToPath(import.meta.url))
const RUNTIME = path.resolve(here, '../../../runtime')
/** The `tx` executable from source: the library is packaged as a user packages it, in a process of its own. */
const TX_BIN = path.resolve(here, '../../../core/src/bin.ts')

const DESIGN = `import { tx } from '@tailwind-x/core'

export const kitTokens = tx.defineTokens({ color: { brand: tx.token() } })

export const kitTheme = tx.createTheme(
    kitTokens,
    { color: { brand: ['#a0b4ff', '#0b0d12'] } },
    { defaultMode: 'system' }
)
`

const CARD = `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-6', backgroundColor: 'bg-sky-100' } })
export const card = tx.className(styles.base)
`

const LIBRARY = {
    'package.json': JSON.stringify({
        name: '@acme/kit',
        version: '1.0.0',
        type: 'module',
        txManifest: 'dist/tx/app.txm',
        dependencies: { '@tailwind-x/runtime': '^1.0.0' },
    }),
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'] } }, package: { linked: 'dist/tx' } }\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/design.ts': DESIGN,
    'src/card.ts': CARD,
    'src/index.ts': `export { card } from './card.js'\nexport { kitTheme } from './design.js'\n`,
}

/** A one-shot `tx package` of the library (its config names the linked target); throws with its output when it fails. */
function packageLibrary(library: string): void {
    const result = spawnSync(
        process.execPath,
        ['--conditions=@tailwind-x/source', TX_BIN, 'package'],
        {
            cwd: library,
            encoding: 'utf8',
            timeout: 120_000,
            env: { ...process.env, NO_COLOR: '1', TX_FORMAT: 'line' },
        }
    )
    if (result.status !== 0)
        throw new Error(
            `tx package exited ${result.status}:\n${result.stdout}\n${result.stderr}`
        )
}

/** A packaged library and an app linking it through a workspace link: both roots. */
function workspaceOn(edge: Edge): { library: string; app: string } {
    const library = edgeProject(edge, LIBRARY)
    linkPackage(library, '@tailwind-x/runtime', RUNTIME)
    packageLibrary(library)
    const app = edgeProject(edge, {
        'package.json': JSON.stringify({ name: 'app', type: 'module' }),
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } }, packages: ['@acme/kit'], trust: { packageAllowlist: ['@acme/kit'] } }\n`,
        'src/app.css': '@import "tailwindcss";\n',
        'src/main.ts': `import './app.css'\nimport { card } from '@acme/kit'\nexport const shown = card\n`,
    })
    linkPackage(app, '@tailwind-x/runtime', RUNTIME)
    linkPackage(app, '@acme/kit', library)
    return { library, app }
}

/**
 * Settles once the server is quiet: the app's first types are written and its watcher has heard nothing for two seconds.
 * A late event of the app's own (its `.tx/` types) would apply a revision that reads the library again by chance.
 */
async function quiet(
    app: string,
    watcher: { on(event: 'all', listener: () => void): unknown }
): Promise<void> {
    let last = Date.now()
    watcher.on('all', () => {
        last = Date.now()
    })
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
        if (
            fs.existsSync(path.join(app, '.tx/env.d.ts')) &&
            Date.now() - last > 2000
        )
            return
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error('the dev server never settled')
}

const viteConfig = (root: string, hmr: boolean): InlineConfig => ({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [tx()],
    resolve: { conditions: ['@tailwind-x/source', ...defaultClientConditions] },
    server: hmr
        ? { middlewareMode: true, ws: false }
        : { middlewareMode: true, hmr: false },
})

for (const edge of EDGES)
    describe(`a workspace-linked library in a Vite dev server, Tailwind ${edge}`, () => {
        for (const hmr of [true, false])
            test(`a one-shot rebuild of the library reaches the served CSS with no restart, HMR ${hmr ? 'on' : 'off'}`, async () => {
                const { library, app } = workspaceOn(edge)
                const server = await createServer(viteConfig(app, hmr))
                try {
                    const cssOf = async () =>
                        (await server.transformRequest('/src/app.css'))!.code
                    const before = await cssOf()
                    assert.ok(before.includes('.bg-sky-100'), 'the class')
                    assert.match(before, /#a0b4ff/iu, 'the theme value')
                    assert.ok(!before.includes('.bg-emerald-300'))
                    await quiet(app, server.watcher)
                    const edit = (file: string, from: string, to: string) => {
                        const absolute = path.join(library, file)
                        fs.writeFileSync(
                            absolute,
                            fs.readFileSync(absolute, 'utf8').replace(from, to)
                        )
                    }
                    edit('src/card.ts', 'bg-sky-100', 'bg-emerald-300')
                    edit('src/design.ts', '#a0b4ff', '#00ff00')
                    packageLibrary(library)
                    const deadline = Date.now() + 60_000
                    let css = before
                    while (Date.now() < deadline) {
                        css = await cssOf()
                        if (
                            css.includes('.bg-emerald-300') &&
                            /#00ff00/iu.test(css)
                        )
                            break
                        await new Promise((resolve) => setTimeout(resolve, 200))
                    }
                    assert.ok(
                        css.includes('.bg-emerald-300'),
                        "the new release's class reached the served CSS"
                    )
                    assert.match(
                        css,
                        /#00ff00/iu,
                        "the new release's theme value reached it"
                    )
                    assert.ok(
                        !css.includes('.bg-sky-100'),
                        "the old release's class left it"
                    )
                    assert.doesNotMatch(css, /#a0b4ff/iu)
                } finally {
                    await server.close()
                }
            }, 300_000)
    })
