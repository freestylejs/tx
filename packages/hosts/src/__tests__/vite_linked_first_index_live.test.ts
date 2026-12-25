/**
 * Live tier: a Vite dev server that starts before a workspace-linked library has its first index (a fresh clone, a
 * cleaned `dist`, both dev scripts started together), on both edges, with Vite's HMR on and off. The first build
 * throws TX1602, and the entry's CSS request fails with it (Vite's overlay), never served as written. The error names
 * the index path the library's `package.json` gives; the session plans that path, so
 * the library's first `tx package` (a process of its own; nothing emits a watcher event by hand, and the app is not
 * edited) produces the event that commits the app's first revision: the served CSS gains the library's class.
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
    'src/card.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-6', backgroundColor: 'bg-sky-100' } })
export const card = tx.className(styles.base)
`,
    'src/index.ts': `export { card } from './card.js'\n`,
}

/** A one-shot `tx package` of the library; throws with its output when it fails. */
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

/** A library never packaged (no `dist/`) and an app linking it through a workspace link: both roots. */
function workspaceOn(edge: Edge): { library: string; app: string } {
    const library = edgeProject(edge, LIBRARY)
    linkPackage(library, '@tailwind-x/runtime', RUNTIME)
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

/** Settles once the server's watcher has heard nothing for two seconds. */
async function quiet(watcher: {
    on(event: 'all', listener: () => void): unknown
}): Promise<void> {
    let last = Date.now()
    watcher.on('all', () => {
        last = Date.now()
    })
    while (Date.now() - last < 2000)
        await new Promise((resolve) => setTimeout(resolve, 100))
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
    describe(`a dev server started before the linked library's first index, Tailwind ${edge}`, () => {
        for (const hmr of [true, false])
            test(`the library's first tx package commits the app's CSS with no restart, HMR ${hmr ? 'on' : 'off'}`, async () => {
                const { library, app } = workspaceOn(edge)
                const server = await createServer(viteConfig(app, hmr))
                try {
                    const cssOf = async () =>
                        (await server.transformRequest('/src/app.css'))!.code
                    // The first build throws (TX1602, no revision): the entry's CSS request fails with it, never served as written.
                    await assert.rejects(cssOf(), /TX1602/u)
                    await quiet(server.watcher)
                    await assert.rejects(cssOf(), /TX1602/u)
                    assert.equal(
                        fs.existsSync(path.join(library, 'dist')),
                        false
                    )
                    packageLibrary(library)
                    const deadline = Date.now() + 60_000
                    let css = ''
                    while (Date.now() < deadline) {
                        css = await cssOf().catch(() => '')
                        if (css.includes('.bg-sky-100')) break
                        await new Promise((resolve) => setTimeout(resolve, 200))
                    }
                    assert.ok(
                        css.includes('.bg-sky-100'),
                        "the library's first package reached the served CSS"
                    )
                    assert.ok(
                        fs.readdirSync(app).every((file) => file !== 'dist'),
                        'the app was not built or edited'
                    )
                } finally {
                    await server.close()
                }
            }, 300_000)
    })
