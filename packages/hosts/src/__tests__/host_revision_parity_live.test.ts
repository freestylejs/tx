import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { Session } from '@tailwind-x/session'
import {
    linkPackage,
    tempProject,
    type ProjectFiles,
} from '@tailwind-x/testkit'
import { createServer } from 'vite'
import { expect, test } from 'vitest'
import webpack, { type Stats } from 'webpack'
import { tx } from '../vite/index.ts'
import {
    OBSERVER_KEY,
    type ObservedEnd,
    type TxViteObserver,
} from '../vite/observer.ts'
import { TailwindXWebpackPlugin } from '../webpack/index.ts'
import { servedOrigin } from './support/served_origin.ts'

const require = createRequire(
    new URL('../../../testkit/edges/tw-4.3.5/package.json', import.meta.url)
)

function project(files: ProjectFiles): string {
    const root = tempProject(files)
    for (const name of ['tailwindcss', '@tailwindcss/oxide'])
        linkPackage(
            root,
            name,
            path.dirname(require.resolve(`${name}/package.json`))
        )
    return root
}

const sheet = '@import "tailwindcss" source(none);\n'
const config = (candidate: string, include = ['./src/**/*.ts']) =>
    'export default ' +
    JSON.stringify({
        entries: {
            app: {
                css: './src/app.css',
                output: './assets/app.css',
                include,
                cssCandidates: [candidate],
            },
        },
    }) +
    '\n'
const alias = (target: string) =>
    JSON.stringify({
        compilerOptions: {
            baseUrl: '.',
            paths: { '@card': ['./src/' + target + '.ts'] },
        },
    })
const style = (padding: string) =>
    `import { tx } from '@tailwind-x/core'; export const card = tx.style({ padding: '${padding}' });\n`

function compilerOf(root: string, out: string) {
    return webpack({
        context: root,
        mode: 'development',
        devtool: false,
        entry: './src/main.ts',
        output: {
            path: path.join(root, out),
            filename: 'main.cjs',
            library: { type: 'commonjs2' },
        },
        module: { rules: [{ test: /\.css$/u, type: 'asset/source' }] },
        infrastructureLogging: { level: 'none' },
        plugins: [new TailwindXWebpackPlugin({ config: './tx.config.ts' })],
    })
}

function delivered(stats: Stats, root: string, out: string) {
    expect(stats.toJson({ all: false, errors: true }).errors).toEqual([])
    const module = { exports: {} }
    runInNewContext(fs.readFileSync(path.join(root, out, 'main.cjs'), 'utf8'), {
        module,
    })
    const exports = module.exports as { css: string; shown: string }
    return {
        css: exports.css,
        shown: exports.shown,
        asset: fs.readFileSync(path.join(root, out, 'assets/app.css'), 'utf8'),
    }
}

async function freshWebpack(root: string) {
    const compiler = compilerOf(root, 'fresh-out')
    try {
        const stats = await new Promise<Stats>((resolve, reject) =>
            compiler.run((error, result) =>
                error
                    ? reject(error)
                    : result
                      ? resolve(result)
                      : reject(new Error('No stats'))
            )
        )
        return delivered(stats, root, 'fresh-out')
    } finally {
        await new Promise<void>((resolve, reject) =>
            compiler.close((error) => (error ? reject(error) : resolve()))
        )
    }
}

test.each(['config', 'alias'] as const)(
    'webpack watch delivers the fresh build after a %s edit and undo',
    async (kind) => {
        const root = project({
            'package.json': '{"type":"module"}',
            'tx.config.ts': config('gap-2'),
            'tsconfig.json': alias('compact'),
            'src/app.css': sheet,
            'src/main.ts': `import css from './app.css'; import { tx } from '@tailwind-x/core'; import { card } from '@card'; import { kept } from './unrelated.js'; export { css, kept }; export const shown = tx.className(card);\n`,
            'src/compact.ts': style('p-4'),
            'src/roomy.ts': style('p-8'),
            'src/unrelated.js': 'export const kept = 1\n',
        })
        // The project is old enough not to be picked up by Watchpack's initial directory scan.
        await sleep(2500)
        const compiler = compilerOf(root, 'watch-out')
        let failure: Error | null = null
        let modified: string[] = []
        const results: {
            modified: string[]
            stats: Stats
            value: ReturnType<typeof delivered>
        }[] = []
        compiler.hooks.watchRun.tap('test', (watched) => {
            modified = [...(watched.modifiedFiles ?? [])].map((file) =>
                path.relative(root, file)
            )
        })
        const watcher = compiler.watch(
            {
                aggregateTimeout: 100,
                ignored: /(?:^|[/\\])(?:\.tx|watch-out|fresh-out)(?:[/\\]|$)/u,
            },
            (error, stats) => {
                if (error) failure = error
                else if (stats) {
                    try {
                        results.push({
                            modified,
                            stats,
                            value: delivered(stats, root, 'watch-out'),
                        })
                    } catch (cause) {
                        failure =
                            cause instanceof Error
                                ? cause
                                : new Error(String(cause))
                    }
                }
            }
        )
        if (watcher === undefined)
            throw new Error('Webpack did not start watching')
        const wait = async (after: number, file?: string) => {
            const deadline = Date.now() + 60_000
            while (Date.now() < deadline) {
                if (failure) throw failure
                const found = results
                    .slice(after)
                    .find(
                        (result) =>
                            file === undefined || result.modified.includes(file)
                    )
                if (found) return found
                await sleep(100)
            }
            throw new Error('webpack did not compile the edit')
        }
        try {
            const first = await wait(0)
            expect(first.value.shown).toBe('p-4')
            expect(first.value.css).toContain('.gap-2')
            expect(first.value.css).toBe(first.value.asset)
            const file = kind === 'config' ? 'tx.config.ts' : 'tsconfig.json'
            const values =
                kind === 'config'
                    ? [config('gap-12'), config('gap-2')]
                    : [alias('roomy'), alias('compact')]
            for (const [index, value] of values.entries()) {
                const count = results.length
                fs.writeFileSync(path.join(root, file), value)
                const live = await wait(count, file)
                const fresh = await freshWebpack(root)
                expect(live.value).toEqual(fresh)
                expect(live.value.shown).toBe(
                    kind === 'alias' && index === 0 ? 'p-8' : 'p-4'
                )
                expect(live.value.css).toContain(
                    kind === 'config' && index === 0 ? '.gap-12' : '.gap-2'
                )
                const { compilation } = live.stats
                const rebuilt = [...compilation.modules]
                    .filter((module) => compilation.builtModules.has(module))
                    .map((module) =>
                        module instanceof compiler.webpack.NormalModule
                            ? module.resource
                            : undefined
                    )
                expect(rebuilt).not.toContain(
                    path.join(root, 'src/unrelated.js')
                )
                expect(rebuilt.includes(path.join(root, 'src/main.ts'))).toBe(
                    kind === 'alias'
                )
            }
        } finally {
            await new Promise<void>((resolve) => watcher.close(() => resolve()))
            await new Promise<void>((resolve) =>
                compiler.close(() => resolve())
            )
        }
    },
    300_000
)

async function freshCss(root: string): Promise<string> {
    const session = await Session.start({
        root,
        css: 'served',
        store: 'bypass',
    })
    try {
        await session.apply([])
        return session.css('app')
    } finally {
        await session.dispose()
    }
}

for (const hmr of [true, false])
    test.each(['source', 'rejection'] as const)(
        `Vite with HMR ${hmr ? 'on' : 'off'} delivers fresh CSS after %s edits`,
        async (kind) => {
            const root = project({
                'package.json': '{"type":"module"}',
                'tx.config.ts': config('p-4'),
                'src/app.css':
                    sheet +
                    '@source "../templates";\n@source not "../templates/excluded";\n@source "../single.html";\n@source "../glob/*.html";\n',
                'src/main.ts': 'export const value = 1\n',
                'templates/nested/existing.html': '<div class="m-17"></div>',
                'templates/excluded/ignored.html': '<div class="m-41"></div>',
                'single.html': '<div class="w-12"></div>',
                'glob/a.html': '<div class="h-12"></div>',
            })
            const ends: ObservedEnd[] = []
            const observer: TxViteObserver = {
                end: (event) => ends.push(event),
            }
            const options = { config: 'tx.config.ts', [OBSERVER_KEY]: observer }
            const server = await createServer({
                root,
                configFile: false,
                logLevel: 'silent',
                plugins: tx(options),
                server: { host: '127.0.0.1', port: 0, hmr },
            })
            const css = async () => {
                const response = await fetch(
                    servedOrigin(server) + '/src/app.css?direct',
                    { headers: { accept: 'text/css' } }
                )
                expect(response.status).toBe(200)
                return response.text()
            }
            const parity = async () => {
                const expected = await freshCss(root)
                await expect
                    .poll(css, { timeout: 15_000, interval: 200 })
                    .toBe(expected)
            }
            const edit = async (
                write: () => void,
                status: ObservedEnd['status']
            ) => {
                const count = ends.length
                write()
                await expect
                    .poll(() => ends.length, { timeout: 15_000, interval: 100 })
                    .toBeGreaterThan(count)
                expect(ends.at(-1)?.status).toBe(status)
            }
            try {
                await server.listen()
                const initial = await css()
                expect(initial).toContain('.m-17')
                expect(initial).not.toContain('.m-41')
                await parity()
                await sleep(1000)
                if (kind === 'source') {
                    const file = path.join(root, 'templates/nested/new.html')
                    await edit(
                        () =>
                            fs.writeFileSync(file, '<div class="m-29"></div>'),
                        'committed'
                    )
                    await parity()
                    assert.ok((await css()).includes('.m-29'))
                    await edit(
                        () =>
                            fs.writeFileSync(file, '<div class="m-31"></div>'),
                        'committed'
                    )
                    await parity()
                    assert.ok(!(await css()).includes('.m-29'))
                    assert.ok((await css()).includes('.m-31'))
                    await edit(() => fs.unlinkSync(file), 'committed')
                    await parity()
                    assert.ok(!(await css()).includes('.m-31'))
                    const count = ends.length
                    fs.writeFileSync(
                        path.join(root, 'templates/excluded/new.html'),
                        '<div class="m-42"></div>'
                    )
                    fs.writeFileSync(
                        path.join(root, 'other.html'),
                        '<div class="m-43"></div>'
                    )
                    await sleep(1000)
                    assert.equal(ends.length, count)
                    await parity()
                } else {
                    const file = path.join(root, 'tx.config.ts')
                    await edit(
                        () =>
                            fs.writeFileSync(
                                file,
                                config('p-8', [
                                    './src/**/*.ts',
                                    '../shared/**/*.ts',
                                ])
                            ),
                        'failed'
                    )
                    assert.ok(JSON.stringify(ends.at(-1)).includes('TX0004'))
                    assert.equal(await css(), initial)
                    await edit(
                        () => fs.writeFileSync(file, config('p-12')),
                        'committed'
                    )
                    await parity()
                    assert.ok((await css()).includes('.p-12'))
                    assert.ok(!(await css()).includes('.p-4'))
                }
            } finally {
                await server.close()
            }
        },
        180_000
    )
