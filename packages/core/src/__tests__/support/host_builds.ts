/**
 * One production build of a TX app per host, for the linked-package e2e: Vite (`vite build` as a
 * library), webpack (with `css-loader` and `style-loader`), `next build --webpack` in a process of its own, and PostCSS
 * over the entry. Each runs the workspace host over its sources (`@tailwind-x/source`).
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'
import { build, defaultClientConditions, type InlineConfig } from 'vite'
import webpack, { type Configuration, type Stats } from 'webpack'
import { tailwindXPostcss } from '@tailwind-x/hosts/postcss'
import { tx } from '@tailwind-x/hosts'
import { TailwindXWebpackPlugin } from '@tailwind-x/hosts/webpack'

const here = path.dirname(fileURLToPath(import.meta.url))
const STRIP_TYPES = path.resolve(
    here,
    '../../../../hosts/src/__tests__/support/strip_types_loader.mjs'
)
const require = createRequire(import.meta.url)
export const packageDir = (name: string): string =>
    path.dirname(require.resolve(`${name}/package.json`))
/** The workspace `withTailwindX`, as a Next config imports it. */
export const NEXT_ENTRY = JSON.stringify(
    path.resolve(here, '../../../../hosts/src/next/index.ts')
)

/** Vite over the app with the TX plugin, resolving the workspace runtime to its sources. */
export const viteConfig = (root: string): InlineConfig => ({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [tx()],
    resolve: { conditions: ['@tailwind-x/source', ...defaultClientConditions] },
})

/** `vite build` of `src/main.ts` as a library: `dist/main.js` and its one stylesheet, whose text it returns. */
export async function viteBuild(app: string): Promise<string> {
    await build({
        ...viteConfig(app),
        build: {
            outDir: 'dist',
            minify: false,
            lib: {
                entry: 'src/main.ts',
                formats: ['es'],
                fileName: 'main',
                cssFileName: 'main',
            },
        },
    })
    return fs.readFileSync(path.join(app, 'dist/main.css'), 'utf8')
}

const webpackConfig = (root: string): Configuration => ({
    mode: 'development',
    devtool: false,
    context: root,
    entry: './src/main.ts',
    output: { path: path.join(root, 'out'), filename: 'main.js' },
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

/** A webpack build of `src/main.ts` into `out/`: its errors, the bundle and the entry's CSS asset (`assets/app.css`). */
export async function webpackBuild(root: string): Promise<{
    readonly errors: readonly string[]
    readonly bundle: () => string
    readonly asset: () => string
}> {
    const compiler = webpack(webpackConfig(root))
    const stats = await new Promise<Stats>((resolve, reject) =>
        compiler.run((error, result) =>
            error ? reject(error) : resolve(result!)
        )
    )
    await new Promise<void>((resolve) => compiler.close(() => resolve()))
    return {
        errors:
            stats
                .toJson({ all: false, errors: true })
                .errors?.map((error) => error.message) ?? [],
        bundle: () => fs.readFileSync(path.join(root, 'out/main.js'), 'utf8'),
        asset: () =>
            fs.readFileSync(path.join(root, 'out/assets/app.css'), 'utf8'),
    }
}

/** Links Next and React into a Next app. */
export function linkNext(
    app: string,
    link: (root: string, name: string, target: string) => void
): void {
    for (const name of ['next', 'react', 'react-dom'])
        link(app, name, packageDir(name))
}

/** `next build --webpack` in the app: its exit status and output. */
export function nextBuild(root: string): {
    readonly status: number | null
    readonly output: string
} {
    // Next picks its bundler from its flags and a set TURBOPACK; the test's own environment decides neither.
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        NODE_OPTIONS: '--conditions=@tailwind-x/source',
        NEXT_TELEMETRY_DISABLED: '1',
        CI: '1',
        NO_COLOR: '1',
        NODE_ENV: 'production',
    }
    delete env.TURBOPACK
    const result = spawnSync(
        process.execPath,
        [path.join(packageDir('next'), 'dist/bin/next'), 'build', '--webpack'],
        { cwd: root, encoding: 'utf8', timeout: 300_000, env }
    )
    return {
        status: result.status,
        output: `${result.stdout}\n${result.stderr}`,
    }
}

/** The text of every file under `directory` whose path ends with `suffix`, joined. */
export function textUnder(directory: string, suffix: string): string {
    return fs
        .readdirSync(directory, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith(suffix))
        .map((file) => fs.readFileSync(path.join(directory, file), 'utf8'))
        .join('\n')
}

/** The app's entry `src/app.css` through PostCSS with the TX plugin: the CSS it becomes. */
export async function postcssBuild(app: string): Promise<string> {
    const from = path.join(app, 'src/app.css')
    const result = await postcss([
        tailwindXPostcss({ config: 'tx.config.ts', entryId: 'app', root: app }),
    ]).process(fs.readFileSync(from, 'utf8'), { from })
    return result.css
}
