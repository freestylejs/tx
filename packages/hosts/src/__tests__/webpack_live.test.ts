/**
 * Live tier: the webpack host with a real webpack, `css-loader` and `style-loader`, and the real session, on the
 * Tailwind edges (integrations guide, "Webpack"). A build serves residuals through the JS/TS pre-loader, the entry's CSS
 * through the CSS pre-loader, and emits the CSS asset under the configured output name; under watch, an edit of a style
 * module, of a producer a reader folds (the reader rebuilt through its registered dependency) and of the CSS entry each
 * rebuild what they change.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Edge, edgeProject, linkPackage } from '@tailwind-x/testkit'
import webpack, { type Configuration, type Stats } from 'webpack'
import { describe, test } from 'vitest'
import { TailwindXWebpackPlugin } from '../webpack/index.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const here = path.dirname(fileURLToPath(import.meta.url))
const RUNTIME = path.resolve(here, '../../../runtime')
const STRIP_TYPES = path.join(here, 'support/strip_types_loader.mjs')
const require = createRequire(import.meta.url)

const STYLES = `import { tx } from '@tailwind-x/core'

export const s = tx.create({
    card: { padding: 'p-6', backgroundColor: 'bg-sky-100' },
    on: { backgroundColor: 'bg-amber-200' },
})

export const own = tx.className(s.on)
`

const PANEL = `import { tx } from '@tailwind-x/core'
import { s } from './styles.js'

export const fixed = tx.className(s.card)
export const pick = (on: boolean) => tx.className(s.card, on && s.on)
`

function projectOn(edge: Edge): string {
    const root = edgeProject(edge, {
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './assets/app.css' } } }\n`,
        'src/app.css': '@import "tailwindcss";\n',
        'src/styles.ts': STYLES,
        'src/panel.ts': PANEL,
        'src/main.ts': `import './app.css'\nexport * from './panel.js'\nexport { own } from './styles.js'\n`,
    })
    linkPackage(root, '@tailwind-x/runtime', RUNTIME)
    return root
}

/** A webpack config over the project: TypeScript through Node's type stripping, CSS through css-loader and style-loader. */
const configOf = (root: string): Configuration => ({
    mode: 'development',
    devtool: false,
    context: root,
    entry: './src/main.ts',
    output: {
        path: path.join(root, 'out'),
        filename: 'main.js',
    },
    resolve: {
        extensions: ['.ts', '.js'],
        extensionAlias: { '.js': ['.ts', '.js'] },
        conditionNames: ['@tailwind-x/source', 'import', 'module', 'default'],
    },
    module: {
        rules: [
            { test: /\.ts$/u, use: [STRIP_TYPES] },
            {
                test: /\.css$/u,
                use: [
                    require.resolve('style-loader'),
                    require.resolve('css-loader'),
                ],
            },
        ],
    },
    infrastructureLogging: { level: 'none' },
    plugins: [new TailwindXWebpackPlugin({ config: './tx.config.ts' })],
})

const errorsOf = (stats: Stats) =>
    stats
        .toJson({ all: false, errors: true })
        .errors?.map((error) => error.message) ?? []

/** The modules a compilation built (its other modules came from the previous compilation). */
const builtModules = (stats: Stats, root: string) =>
    [...stats.compilation.modules]
        .filter((module) => stats.compilation.builtModules.has(module))
        .map((module) => (module as { resource?: string }).resource)
        .filter((file): file is string => typeof file === 'string')
        .map((file) => path.relative(root, file))

const bundle = (root: string) =>
    fs.readFileSync(path.join(root, 'out/main.js'), 'utf8')

const asset = (root: string) =>
    fs.readFileSync(path.join(root, 'out/assets/app.css'), 'utf8')

for (const edge of EDGES)
    describe(`webpack host on Tailwind ${edge}`, () => {
        test('a build serves residuals and the entry CSS, and emits the CSS asset', async () => {
            const root = projectOn(edge)
            const compiler = webpack(configOf(root))
            const stats = await new Promise<Stats>((resolve, reject) =>
                compiler.run((error, result) =>
                    error ? reject(error) : resolve(result!)
                )
            )
            await new Promise<void>((resolve) =>
                compiler.close(() => resolve())
            )
            assert.deepEqual(errorsOf(stats), [])
            const js = bundle(root)
            assert.match(js, /p-6 bg-sky-100/u, 'the folded residual')
            assert.doesNotMatch(
                js,
                /from ['"]@tailwind-x\/core['"]|tx\.create/u
            )
            assert.match(
                js,
                /\.bg-amber-200/u,
                'the CSS module carries the entry CSS'
            )
            const css = asset(root)
            for (const name of ['p-6', 'bg-sky-100', 'bg-amber-200'])
                assert.ok(css.includes(`.${name}`), `.${name} in the asset`)
            assert.ok(
                fs.existsSync(path.join(root, '.tx/env.d.ts')),
                'a one-shot build writes its types'
            )
            assert.equal(
                fs.existsSync(path.join(root, 'assets/app.css')),
                false,
                'the session writes no CSS; webpack emits it'
            )
        }, 180_000)

        test('watch mode rebuilds a style module, a folding reader and the CSS entry', async () => {
            const root = projectOn(edge)
            // Webpack's watcher reports a watched directory as changed when it was born within its file-system accuracy
            // (2 s) of the first compilation's start ("scan (dir)"), and webpack's resolver watches the project root and
            // `src`. Dating the files back does not change a directory's birth time, so the fixture ages first: a second
            // compilation can then only be TX's.
            await new Promise((resolve) => setTimeout(resolve, 2500))
            const compiler = webpack(configOf(root))
            const results: Stats[] = []
            const reports: string[] = []
            compiler.hooks.watchRun.tap('test', (watched) =>
                reports.push(
                    JSON.stringify({
                        modified: [...(watched.modifiedFiles ?? [])],
                        removed: [...(watched.removedFiles ?? [])],
                    })
                )
            )
            const watching = compiler.watch(
                { aggregateTimeout: 50 },
                (error, stats) => {
                    if (error) throw error
                    results.push(stats!)
                }
            )
            /**
             * The first compilation after the last edit for which `matches` holds. Webpack's watcher may compile once
             * more for an edit made within its file-system accuracy of a compilation's start; that one builds nothing.
             */
            let seen = 0
            const compilation = async (matches: (stats: Stats) => boolean) => {
                const deadline = Date.now() + 90_000
                for (;;) {
                    const found = results.slice(seen).find(matches)
                    if (found) {
                        seen = results.indexOf(found) + 1
                        return found
                    }
                    assert.ok(Date.now() < deadline, 'the edit was compiled')
                    await new Promise((resolve) => setTimeout(resolve, 100))
                }
            }
            const building = (file: string) => (stats: Stats) =>
                builtModules(stats, root).includes(file)
            const edit = (file: string, text: string) => {
                seen = results.length
                fs.writeFileSync(path.join(root, file), text)
            }
            try {
                const first = await compilation(() => true)
                assert.deepEqual(errorsOf(first), [])
                assert.match(bundle(root), /p-6 bg-sky-100/u)
                // Neither the emitted output nor the rendered types are an edit: no compilation follows on its own.
                await new Promise((resolve) => setTimeout(resolve, 2500))
                assert.equal(
                    results.length,
                    1,
                    `no rebuild without an edit: ${reports.join('; ')}`
                )

                // (a) and (b): the style module changes, and the reader folding its handle is rebuilt for it.
                edit(
                    'src/styles.ts',
                    STYLES.replace('bg-sky-100', 'bg-emerald-300')
                )
                const second = await compilation(building('src/styles.ts'))
                assert.deepEqual(errorsOf(second), [])
                const built = builtModules(second, root)
                assert.ok(
                    built.includes('src/styles.ts'),
                    `styles rebuilt: ${built}`
                )
                assert.ok(
                    built.includes('src/panel.ts'),
                    `the folding reader rebuilt through its dependency: ${built}`
                )
                assert.ok(
                    !built.includes('src/main.ts'),
                    `main untouched: ${built}`
                )
                assert.match(bundle(root), /p-6 bg-emerald-300/u)
                assert.doesNotMatch(bundle(root), /p-6 bg-sky-100/u)
                assert.ok(asset(root).includes('.bg-emerald-300'))
                assert.ok(!asset(root).includes('.bg-sky-100'))

                // (c): the CSS entry.
                edit(
                    'src/app.css',
                    '@import "tailwindcss";\n.from-entry { @apply mt-7; }\n'
                )
                const third = await compilation(building('src/app.css'))
                assert.deepEqual(errorsOf(third), [])
                assert.ok(
                    builtModules(third, root).includes('src/app.css'),
                    'the CSS entry rebuilt'
                )
                assert.match(asset(root), /\.from-entry/u)
                assert.match(bundle(root), /\.from-entry/u)

                // (d): a new file an include glob admits, imported by nothing, still reaches the CSS.
                edit(
                    'src/extra.ts',
                    "import { tx } from '@tailwind-x/core'\n\nexport const x = tx.create({ y: { color: 'text-lime-500' } })\n"
                )
                await compilation(building('src/app.css'))
                assert.ok(asset(root).includes('.text-lime-500'))

                // A failed revision is the compilation's error; the next good edit recovers.
                edit(
                    'src/styles.ts',
                    STYLES.replace("padding: 'p-6'", "paddng: 'p-6'")
                )
                const fourth = await compilation(
                    (stats) => errorsOf(stats).length > 0
                )
                assert.ok(
                    errorsOf(fourth).some((message) => /paddng/u.test(message)),
                    `the failure is reported: ${errorsOf(fourth)}`
                )
                edit(
                    'src/styles.ts',
                    STYLES.replace('bg-sky-100', 'bg-rose-400')
                )
                const fifth = await compilation(building('src/styles.ts'))
                assert.deepEqual(errorsOf(fifth), [])
                assert.match(bundle(root), /p-6 bg-rose-400/u)
            } finally {
                await new Promise<void>((resolve) =>
                    watching!.close(() => resolve())
                )
            }
        }, 300_000)
    })
