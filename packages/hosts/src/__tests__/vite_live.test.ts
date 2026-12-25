/**
 * Live tier: the Vite host with a real Vite, the real session and both children, on the Tailwind edges
 * (session reference §14 Live; I13 subset). `vite build` ships the residual and the entry's CSS; a dev server serves a
 * text edit's CSS and residual after its file event.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    build,
    createServer,
    defaultClientConditions,
    type InlineConfig,
    type Rollup,
} from 'vite'
import { describe, test } from 'vitest'
import { tx } from '../vite/index.ts'
import { type Edge, edgeProject } from '@tailwind-x/testkit'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const RUNTIME = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../runtime'
)

const STYLES = `import { tx } from '@tailwind-x/core'

export const s = tx.create({
    card: { padding: 'p-6', backgroundColor: 'bg-sky-100' },
    on: { backgroundColor: 'bg-amber-200' },
})
`

const PANEL = `import { tx } from '@tailwind-x/core'
import { s } from './styles.js'

export const fixed = tx.className(s.card)
export const pick = (on: boolean, xstyle?: unknown) => tx.className(s.card, on && s.on, xstyle)
export const raw = 'rounded-lg shadow'
`

function projectOn(edge: Edge): string {
    const root = edgeProject(edge, {
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
        'src/app.css': '@import "tailwindcss";\n',
        'src/styles.ts': STYLES,
        'src/panel.ts': PANEL,
        'src/main.ts': `import './app.css'\nexport * from './panel.js'\n`,
    })
    fs.mkdirSync(path.join(root, 'node_modules/@tailwind-x'), {
        recursive: true,
    })
    fs.symlinkSync(
        RUNTIME,
        path.join(root, 'node_modules/@tailwind-x/runtime'),
        'dir'
    )
    return root
}

/** Vite over the project, resolving the workspace runtime to its sources. */
const viteConfig = (root: string): InlineConfig => ({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [tx()],
    resolve: { conditions: ['@tailwind-x/source', ...defaultClientConditions] },
})

const hasRule = (css: string, name: string) => css.includes(`.${name}`)

for (const edge of EDGES)
    describe(`Vite host on Tailwind ${edge}`, () => {
        test('vite build ships the residual and the CSS of every class', async () => {
            const root = projectOn(edge)
            const result = (await build({
                ...viteConfig(root),
                build: {
                    write: false,
                    minify: false,
                    lib: {
                        entry: 'src/main.ts',
                        formats: ['es'],
                        fileName: 'main',
                    },
                },
            })) as Rollup.RollupOutput[] | Rollup.RollupOutput
            const output = (Array.isArray(result) ? result[0]! : result).output
            const js = output
                .filter(
                    (item): item is Rollup.OutputChunk => item.type === 'chunk'
                )
                .map((chunk) => chunk.code)
                .join('\n')
            const css = output
                .filter(
                    (item): item is Rollup.OutputAsset => item.type === 'asset'
                )
                .filter((asset) => asset.fileName.endsWith('.css'))
                .map((asset) => String(asset.source))
                .join('\n')
            assert.doesNotMatch(js, /\btx\.|@tailwind-x\/core['"]/u)
            assert.match(js, /"p-6 bg-sky-100"/u)
            assert.match(js, /__txStyle/u)
            for (const name of [
                'p-6',
                'bg-sky-100',
                'bg-amber-200',
                'rounded-lg',
                'shadow',
            ])
                assert.ok(
                    hasRule(css, name),
                    `${edge}: .${name} in the built CSS`
                )
            assert.equal(fs.existsSync(path.join(root, 'dist/app.css')), false)
            assert.match(
                fs.readFileSync(path.join(root, '.tx/env.d.ts'), 'utf8'),
                /interface Project \{/u,
                'a one-shot build writes its types before it exits'
            )
        }, 180_000)

        test('a dev server serves a text edit after its file event', async () => {
            const root = projectOn(edge)
            const server = await createServer({
                ...viteConfig(root),
                server: { middlewareMode: true, ws: false },
            })
            try {
                const panel = await server.transformRequest('/src/panel.ts')
                assert.match(panel!.code, /"p-6 bg-sky-100"/u)
                const before = await server.transformRequest('/src/app.css')
                assert.ok(before!.code.includes('bg-sky-100'))
                assert.ok(!before!.code.includes('bg-emerald-300'))

                const file = path.join(root, 'src/styles.ts')
                fs.writeFileSync(
                    file,
                    STYLES.replace('bg-sky-100', 'bg-emerald-300')
                )
                server.watcher.emit('change', file)
                const deadline = Date.now() + 60_000
                let css = ''
                while (Date.now() < deadline) {
                    css = (await server.transformRequest('/src/app.css'))!.code
                    if (css.includes('bg-emerald-300')) break
                    await new Promise((resolve) => setTimeout(resolve, 100))
                }
                assert.ok(
                    css.includes('bg-emerald-300'),
                    'the edit reached the CSS'
                )
                assert.ok(
                    !css.includes('bg-sky-100'),
                    'the removed class left it'
                )
                const after = await server.transformRequest('/src/panel.ts')
                assert.match(after!.code, /"p-6 bg-emerald-300"/u)
            } finally {
                await server.close()
            }
        }, 180_000)

        test("with Vite's HMR off, a dev server serves a text edit's CSS after its file event", async () => {
            const root = projectOn(edge)
            const server = await createServer({
                ...viteConfig(root),
                server: { middlewareMode: true, hmr: false },
            })
            try {
                const before = await server.transformRequest('/src/app.css')
                assert.ok(before!.code.includes('bg-sky-100'))

                const file = path.join(root, 'src/styles.ts')
                fs.writeFileSync(
                    file,
                    STYLES.replace('bg-sky-100', 'bg-emerald-300')
                )
                server.watcher.emit('change', file)
                const deadline = Date.now() + 60_000
                let css = ''
                while (Date.now() < deadline) {
                    css = (await server.transformRequest('/src/app.css'))!.code
                    if (css.includes('bg-emerald-300')) break
                    await new Promise((resolve) => setTimeout(resolve, 100))
                }
                assert.ok(
                    css.includes('bg-emerald-300'),
                    'the edit reached the CSS Vite serves'
                )
                assert.ok(
                    !css.includes('bg-sky-100'),
                    'the removed class left it'
                )
                const after = await server.transformRequest('/src/panel.ts')
                assert.match(after!.code, /"p-6 bg-emerald-300"/u)
            } finally {
                await server.close()
            }
        }, 180_000)

        test('a dev server renders the types after each revision, without holding the edit back', async () => {
            const root = projectOn(edge)
            const keysWith = (needle: string) => {
                const catalogues = path.join(root, '.tx/types/catalogue')
                if (!fs.existsSync(catalogues)) return false
                return fs
                    .readdirSync(catalogues)
                    .some((id) =>
                        fs
                            .readdirSync(path.join(catalogues, id))
                            .some((file) =>
                                fs
                                    .readFileSync(
                                        path.join(catalogues, id, file),
                                        'utf8'
                                    )
                                    .includes(needle)
                            )
                    )
            }
            const until = async (done: () => boolean, what: string) => {
                const deadline = Date.now() + 60_000
                while (!done() && Date.now() < deadline)
                    await new Promise((resolve) => setTimeout(resolve, 100))
                assert.ok(done(), what)
            }
            const server = await createServer({
                ...viteConfig(root),
                server: { middlewareMode: true, ws: false },
            })
            try {
                await server.transformRequest('/src/app.css')
                await until(
                    () => fs.existsSync(path.join(root, '.tx/env.d.ts')),
                    'the first revision rendered its types'
                )
                assert.equal(keysWith('brand"'), false)
                const css = path.join(root, 'src/app.css')
                fs.writeFileSync(
                    css,
                    '@import "tailwindcss";\n@theme { --color-brand: #123456; }\n'
                )
                server.watcher.emit('change', css)
                await until(
                    () => keysWith('brand"'),
                    'the @theme edit reached the types'
                )
                await until(
                    () =>
                        fs.readdirSync(path.join(root, '.tx/types/catalogue'))
                            .length === 1,
                    'the previous catalogue layer was removed'
                )
            } finally {
                await server.close()
            }
        }, 180_000)

        test('a dev transform returns a map that resolves code after a tx call on its line to its own column', async () => {
            const root = projectOn(edge)
            const source = `import { tx } from '@tailwind-x/core'
const s = tx.create({ a: { padding: 'p-4' } })
export const name = tx.className(s.a); export const laterIdentifier = name.length
`
            fs.writeFileSync(path.join(root, 'src/line.ts'), source)
            const server = await createServer({
                ...viteConfig(root),
                server: { middlewareMode: true, ws: false },
            })
            try {
                const result = await server.transformRequest('/src/line.ts')
                assert.ok(result?.map, 'the residual carries a map')
                const map = result.map as {
                    mappings: string
                    sources: string[]
                }
                const at = result.code.indexOf('laterIdentifier')
                assert.ok(at > 0, result.code)
                const before = result.code.slice(0, at).split('\n')
                const original = originalOf(
                    map.mappings,
                    before.length - 1,
                    before.at(-1)!.length
                )
                const line = source.split('\n')[2]!
                assert.deepEqual(original, [2, line.indexOf('laterIdentifier')])
            } finally {
                await server.close()
            }
        }, 180_000)
    })

const BASE64 =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** The original line and column (0-based) a V3 map gives a generated position: the last segment at or before it. */
function originalOf(
    mappings: string,
    line: number,
    column: number
): [number, number] | null {
    let sourceLine = 0
    let sourceColumn = 0
    let found: [number, number] | null = null
    for (const [index, encoded] of mappings.split(';').entries()) {
        let generated = 0
        for (const segment of encoded ? encoded.split(',') : []) {
            const values: number[] = []
            let value = 0
            let shift = 0
            for (const character of segment) {
                const digit = BASE64.indexOf(character)
                value += (digit & 31) << shift
                if (digit & 32) shift += 5
                else {
                    values.push(value & 1 ? -(value >> 1) : value >> 1)
                    value = 0
                    shift = 0
                }
            }
            generated += values[0]!
            if (values.length < 4) continue
            sourceLine += values[2]!
            sourceColumn += values[3]!
            if (index === line && generated <= column)
                found = [sourceLine, sourceColumn]
        }
        if (index === line) return found
    }
    return found
}
