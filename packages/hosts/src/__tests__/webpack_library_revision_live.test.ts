import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import webpack from 'webpack'
import { afterEach, describe, expect, it } from 'vitest'
import { precompiledMarkerOf } from '../library_css.ts'
import { TailwindXWebpackPlugin } from '../webpack/index.ts'

const repo = path.resolve(import.meta.dirname, '../../../..')
const edgeRequire = createRequire(
    path.join(repo, 'packages/testkit/edges/tw-4.3.5/package.json')
)
const cli = path.join(repo, 'packages/core/dist/bin.js')
function put(root: string, relative: string, contents: string): string {
    const file = path.join(root, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents)
    return file
}

function linkPackage(root: string, name: string, target: string): void {
    const link = path.join(root, 'node_modules', name)
    fs.mkdirSync(path.dirname(link), { recursive: true })
    fs.symlinkSync(fs.realpathSync(target), link, 'dir')
}

function dependencies(root: string): void {
    for (const name of ['tailwindcss', '@tailwindcss/oxide'])
        linkPackage(
            root,
            name,
            path.dirname(edgeRequire.resolve(name + '/package.json'))
        )
    linkPackage(root, '@tailwind-x/core', path.join(repo, 'packages/core'))
    linkPackage(
        root,
        '@tailwind-x/runtime',
        path.join(repo, 'packages/runtime')
    )
}

function appConfig(linked: boolean): string {
    return (
        'export default ' +
        JSON.stringify({
            entries: {
                app: {
                    css: './src/app.css',
                    include: ['./src/**/*.ts'],
                    output: './assets/app.css',
                },
            },
            ...(linked
                ? {
                      packages: ['@acme/kit'],
                      trust: { packageAllowlist: ['@acme/kit'] },
                  }
                : {}),
        }) +
        '\n'
    )
}

function makeWebpack(app: string, output: string) {
    return webpack({
        mode: 'development',
        devtool: false,
        context: app,
        entry: './src/main.ts',
        output: {
            path: path.join(app, output),
            filename: 'main.cjs',
            library: { type: 'commonjs2' },
        },
        module: { rules: [{ test: /\.css$/u, type: 'asset/source' }] },
        infrastructureLogging: { level: 'none' },
        plugins: [new TailwindXWebpackPlugin({ config: './tx.config.ts' })],
    })
}

function sameFile(left: string, right: string): boolean {
    const resolve = (file: string) =>
        fs.existsSync(file) ? fs.realpathSync(file) : path.resolve(file)
    return resolve(left) === resolve(right)
}

function builtResources(stats: webpack.Stats): string[] {
    const compilation = stats.compilation
    const built = compilation.builtModules ?? new Set()
    return [...compilation.modules]
        .filter((module) => built.has(module))
        .map((module) => {
            if (module instanceof webpack.NormalModule)
                return module.resource ?? ''
            return ''
        })
        .filter(Boolean)
}

function observe(stats: webpack.Stats, app: string, output: string) {
    const errors = stats.toJson({ all: false, errors: true }).errors ?? []
    const bundleFile = path.join(app, output, 'main.cjs')
    const assetFile = path.join(app, output, 'assets/app.css')
    const bundle = fs.existsSync(bundleFile)
        ? fs.readFileSync(bundleFile, 'utf8')
        : ''
    const asset = fs.existsSync(assetFile)
        ? fs.readFileSync(assetFile, 'utf8')
        : ''
    return {
        errors: errors.map((error) => error.message ?? ''),
        libraryPrecompiled: /tx-precompiled @acme\/kit@/u.test(bundle),
        libraryAuthored: bundle.includes('library-owned'),
        libraryAuthoredV2: bundle.includes('library-owned-v2'),
        appClass: /\.p-6\s*\{/u.test(asset),
        bundle,
        asset,
        built: builtResources(stats),
    }
}

async function run(
    compiler: ReturnType<typeof makeWebpack>
): Promise<webpack.Stats> {
    return new Promise((resolve, reject) => {
        compiler.run((error, stats) => {
            if (error) reject(error)
            else if (stats === undefined)
                reject(new Error('webpack returned no stats'))
            else resolve(stats)
        })
    })
}

async function close(compiler: ReturnType<typeof makeWebpack>): Promise<void> {
    await new Promise<void>((resolve, reject) =>
        compiler.close((error) => (error ? reject(error) : resolve()))
    )
}

async function fresh(app: string) {
    const compiler = makeWebpack(app, 'fresh-out')
    try {
        return observe(await run(compiler), app, 'fresh-out')
    } finally {
        await close(compiler)
    }
}

function filesUnder(root: string): string[] {
    if (!fs.existsSync(root)) return []
    return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
        const file = path.join(root, entry.name)
        return entry.isDirectory() ? filesUnder(file) : [file]
    })
}

const temporaryRoots: string[] = []

describe('webpack native cache: linked library CSS decisions', () => {
    afterEach(() => {
        for (const root of temporaryRoots.splice(0))
            fs.rmSync(root, { recursive: true, force: true })
    })

    it('tracks link, unlink, undo, version refusal, and companion changes without rebuilding unrelated CSS', async () => {
        const root = fs.mkdtempSync(
            path.join(repo, '.tmp-webpack-library-revision-')
        )
        temporaryRoots.push(root)
        const library = path.join(root, 'library')
        const app = path.join(root, 'app')
        const unrelatedCss = put(
            app,
            'src/unrelated.css',
            '.unrelated { color: blue; }\n'
        )
        const libraryPackage = {
            name: '@acme/kit',
            version: '1.0.0',
            type: 'module',
            main: 'dist/precompiled/.tx-source/app/src/index.js',
            txManifest: 'dist/tx/app.txm',
            dependencies: { '@tailwind-x/runtime': '^1.0.0' },
        }

        fs.mkdirSync(library, { recursive: true })
        dependencies(library)
        put(library, 'package.json', JSON.stringify(libraryPackage))
        put(
            library,
            'tx.config.ts',
            "export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'] } }, package: { linked: 'dist/tx', precompiled: 'dist/precompiled' } }\n"
        )
        put(
            library,
            'src/styles.css',
            '@import "tailwindcss" source(none);\n.library-owned { color: red; }\n'
        )
        put(
            library,
            'src/index.ts',
            "import { tx } from '@tailwind-x/core'; const card = tx.style({ padding: 'p-6' }); export const shown = tx.className(card);\n"
        )

        const packaged = spawnSync(process.execPath, [cli, 'package'], {
            cwd: library,
            encoding: 'utf8',
            timeout: 180_000,
        })
        assert.equal(
            packaged.status,
            0,
            `tx package failed:\\n${packaged.stdout}\\n${packaged.stderr}`
        )
        expect(fs.existsSync(path.join(library, 'dist/tx/app.txm'))).toBe(true)

        const precompiledCss = filesUnder(
            path.join(library, 'dist/precompiled')
        ).find(
            (file) =>
                file.endsWith('.css') &&
                fs
                    .readFileSync(file, 'utf8')
                    .includes('tx-precompiled @acme/kit@1.0.0')
        )
        assert.ok(precompiledCss, 'tx package emitted marked precompiled CSS')
        const marker = precompiledMarkerOf(
            fs.readFileSync(precompiledCss, 'utf8')
        )
        assert.ok(marker, 'precompiled CSS has its package marker')
        assert.ok(marker.authored, 'the marker names its authored companion')
        const precompiledV1 = fs.readFileSync(precompiledCss, 'utf8')
        const packageLibrary = () => {
            const result = spawnSync(process.execPath, [cli, 'package'], {
                cwd: library,
                encoding: 'utf8',
                timeout: 180_000,
            })
            assert.equal(
                result.status,
                0,
                `tx package failed:\n${result.stdout}\n${result.stderr}`
            )
        }
        const companion = path.join(
            path.dirname(precompiledCss),
            marker.authored
        )
        expect(fs.existsSync(companion)).toBe(true)

        dependencies(app)
        linkPackage(app, '@acme/kit', library)
        put(app, 'package.json', '{"name":"app","type":"module"}\n')
        put(app, 'tx.config.ts', appConfig(false))
        put(app, 'src/app.css', '@import "tailwindcss" source(none);\n')
        put(
            app,
            'src/main.ts',
            "import './app.css'; import './unrelated.css'; import { shown } from '@acme/kit'; export { shown };\n"
        )

        const compiler = makeWebpack(app, 'watch-out')
        const results: Array<{
            modified: string[]
            state: ReturnType<typeof observe>
        }> = []
        let failure: Error | null = null
        let modified: string[] = []
        compiler.hooks.watchRun.tap('library-revision-test', (watching) => {
            modified = [...(watching.modifiedFiles ?? [])].map((file) =>
                path.resolve(file)
            )
        })
        const watcher = compiler.watch(
            {
                aggregateTimeout: 100,
                ignored: /(?:^|[/\\])(?:\.tx|watch-out|fresh-out)(?:[/\\]|$)/u,
            },
            (error, stats) => {
                if (error !== null) {
                    failure = error
                    return
                }
                if (stats === undefined) return
                results.push({
                    modified,
                    state: observe(stats, app, 'watch-out'),
                })
            }
        )

        const waitFor = async (
            after: number,
            predicate: (result: (typeof results)[number]) => boolean
        ) => {
            const deadline = Date.now() + 120_000
            while (Date.now() < deadline) {
                if (failure !== null) throw failure
                const result = results.slice(after).find(predicate)
                if (result !== undefined) return result
                await sleep(100)
            }
            throw new Error('webpack watch timed out')
        }
        const waitSettled = async (
            after: number,
            predicate: (result: (typeof results)[number]) => boolean
        ) => {
            const first = await waitFor(after, predicate)
            let count = results.length
            let quietAt = Date.now()
            while (Date.now() - quietAt < 350) {
                await sleep(50)
                if (failure !== null) throw failure
                if (results.length !== count) {
                    count = results.length
                    quietAt = Date.now()
                }
            }
            return results.at(-1) ?? first
        }
        const assertFreshParity = async (live: ReturnType<typeof observe>) => {
            const expected = await fresh(app)
            expect(expected.errors).toEqual([])
            expect(live.errors).toEqual([])
            expect(live.libraryPrecompiled).toBe(expected.libraryPrecompiled)
            expect(live.libraryAuthored).toBe(expected.libraryAuthored)
            expect(live.libraryAuthoredV2).toBe(expected.libraryAuthoredV2)
            expect(live.appClass).toBe(expected.appClass)
            expect(live.asset).toBe(expected.asset)
        }
        const assertSelectiveRebuild = (state: ReturnType<typeof observe>) => {
            expect(
                state.built.some((file) => sameFile(file, precompiledCss))
            ).toBe(true)
            expect(
                state.built.some((file) => sameFile(file, unrelatedCss))
            ).toBe(false)
        }

        try {
            const initial = await waitFor(0, () => true)
            expect(initial.state.errors).toEqual([])
            expect(initial.state.libraryPrecompiled).toBe(true)
            expect(initial.state.appClass).toBe(false)

            let after = results.length
            put(app, 'tx.config.ts', appConfig(true))
            const linked = await waitSettled(after, (result) =>
                result.modified.includes(path.join(app, 'tx.config.ts'))
            )
            expect(linked.state.libraryPrecompiled).toBe(false)
            expect(linked.state.libraryAuthored).toBe(true)
            expect(linked.state.appClass).toBe(true)
            assertSelectiveRebuild(linked.state)
            await assertFreshParity(linked.state)

            after = results.length
            fs.writeFileSync(
                companion,
                fs
                    .readFileSync(companion, 'utf8')
                    .replace('library-owned', 'library-owned-v2')
            )
            const companionChanged = await waitSettled(after, (result) =>
                result.modified.includes(companion)
            )
            expect(companionChanged.state.libraryAuthoredV2).toBe(true)
            assertSelectiveRebuild(companionChanged.state)
            await assertFreshParity(companionChanged.state)

            after = results.length
            put(app, 'tx.config.ts', appConfig(false))
            const unlinked = await waitSettled(after, (result) =>
                result.modified.includes(path.join(app, 'tx.config.ts'))
            )
            expect(unlinked.state.errors).toEqual([])
            expect(unlinked.state.libraryPrecompiled).toBe(true)
            expect(unlinked.state.appClass).toBe(false)
            assertSelectiveRebuild(unlinked.state)
            await assertFreshParity(unlinked.state)

            after = results.length
            put(app, 'tx.config.ts', appConfig(true))
            const relinked = await waitSettled(after, (result) =>
                result.modified.includes(path.join(app, 'tx.config.ts'))
            )
            expect(relinked.state.libraryPrecompiled).toBe(false)
            expect(relinked.state.appClass).toBe(true)
            assertSelectiveRebuild(relinked.state)
            await assertFreshParity(relinked.state)

            after = results.length
            put(
                library,
                'package.json',
                JSON.stringify({ ...libraryPackage, version: '2.0.0' })
            )
            // Refresh the linked index to v2 but leave the shipped CSS at v1: the consumer must refuse it.
            packageLibrary()
            fs.writeFileSync(precompiledCss, precompiledV1)
            const refused = await waitSettled(after, (result) =>
                result.modified.includes(path.join(library, 'package.json'))
            )
            expect(
                refused.state.errors.some((message) =>
                    message.includes('TX1602')
                )
            ).toBe(true)
            assertSelectiveRebuild(refused.state)
            expect(refused.state.libraryPrecompiled).toBe(false)

            after = results.length
            put(library, 'package.json', JSON.stringify(libraryPackage))
            packageLibrary()
            const restored = await waitSettled(after, (result) =>
                result.modified.includes(path.join(library, 'package.json'))
            )
            expect(restored.state.errors).toEqual([])
            expect(restored.state.libraryPrecompiled).toBe(false)
            expect(restored.state.appClass).toBe(true)
            assertSelectiveRebuild(restored.state)
            await assertFreshParity(restored.state)
        } finally {
            if (watcher !== undefined)
                await new Promise<void>((resolve, reject) =>
                    watcher.close((error) =>
                        error ? reject(error) : resolve()
                    )
                )
            await close(compiler)
            fs.rmSync(root, { recursive: true, force: true })
        }
    }, 300_000)
})
