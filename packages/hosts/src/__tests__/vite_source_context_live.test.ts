/**
 * Live tier: a context directory that leaves the plan, on both edges, with Vite's HMR on and off. The app's stylesheet
 * imports `shared/theme.css` from beside the app and has `@source "../../shared/*.html"`, which adds no file yet. The
 * `@source` line is then removed, and `shared/theme.css` is edited: its new value reaches the served CSS with no
 * restart. Vite's watcher unwatches a directory by ignoring everything under it, so the host never unwatches a context
 * directory (session reference §14 Live); unwatching `shared` would have silenced the planned `theme.css` in it.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { createServer, defaultClientConditions, type InlineConfig } from 'vite'
import { describe, test } from 'vitest'
import { tx } from '../vite/index.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const STYLESHEET = (source: boolean, mark: string) =>
    `@import "tailwindcss";\n@import "../../shared/theme.css";\n${source ? '@source "../../shared/*.html";\n' : ''}.mark { color: ${mark}; }\n`

const WORKSPACE = {
    'app/package.json': JSON.stringify({ name: 'app', type: 'module' }),
    'app/tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
    'app/src/app.css': STYLESHEET(true, '#000001'),
    'app/src/main.ts': `import './app.css'\nexport const shown = 1\n`,
    'shared/theme.css': '.witness { color: #a1b2c3; }\n',
}

/** Settles once the dev server's watcher has heard nothing for 2 s. */
async function quiet(watcher: {
    on(event: 'all', listener: () => void): unknown
}): Promise<void> {
    let last = Date.now()
    watcher.on('all', () => {
        last = Date.now()
    })
    const deadline = Date.now() + 60_000
    while (Date.now() - last < 2000) {
        if (Date.now() > deadline)
            throw new Error('the dev server never settled')
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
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
    describe(`a context directory that leaves the plan, Tailwind ${edge}`, () => {
        for (const hmr of [true, false])
            test(`a planned stylesheet in it still reaches the served CSS, HMR ${hmr ? 'on' : 'off'}`, async () => {
                const workspace = edgeProject(edge, WORKSPACE)
                const app = path.join(workspace, 'app')
                const server = await createServer(viteConfig(app, hmr))
                try {
                    const cssOf = async () =>
                        (await server.transformRequest('/src/app.css'))!.code
                    /** The served CSS once it holds `text`, or after 60 s. */
                    const served = async (text: string) => {
                        const deadline = Date.now() + 60_000
                        let css = await cssOf()
                        while (!css.includes(text) && Date.now() < deadline) {
                            await new Promise((resolve) =>
                                setTimeout(resolve, 200)
                            )
                            css = await cssOf()
                        }
                        return css
                    }
                    const before = await cssOf()
                    assert.ok(
                        before.includes('#a1b2c3'),
                        'the imported stylesheet'
                    )
                    await quiet(server.watcher)
                    fs.writeFileSync(
                        path.join(app, 'src/app.css'),
                        STYLESHEET(false, '#000002')
                    )
                    assert.ok(
                        (await served('#000002')).includes('#000002'),
                        'the revision without the @source line'
                    )
                    await quiet(server.watcher)
                    fs.writeFileSync(
                        path.join(workspace, 'shared/theme.css'),
                        '.witness { color: #d4e5f6; }\n'
                    )
                    const after = await served('#d4e5f6')
                    assert.ok(
                        after.includes('#d4e5f6'),
                        'the edit of shared/theme.css reached the served CSS'
                    )
                    assert.ok(
                        !after.includes('#a1b2c3'),
                        'the old value left it'
                    )
                } finally {
                    await server.close()
                }
            }, 300_000)
    })
