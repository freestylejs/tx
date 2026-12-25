import fs from 'node:fs'
import path from 'node:path'
import { Session } from '@tailwind-x/session'
import { ChromiumWitness, linkPackage, tempProject } from '@tailwind-x/testkit'
import { createRequire } from 'node:module'
import { build, createServer } from 'vite'
import { expect, test } from 'vitest'
import { tx } from '../vite/index.ts'
import webpack from 'webpack'
import { TailwindXWebpackPlugin } from '../webpack/index.ts'

const ENTRY = '@import "tailwindcss" source(none);\n'
const codeOf = (loaded: string | { code: string } | null | void) =>
    typeof loaded === 'string' ? loaded : loaded?.code
const require = createRequire(import.meta.url)
function project(files: Record<string, string>) {
    const root = tempProject(files)
    for (const name of ['tailwindcss', '@tailwindcss/oxide'])
        linkPackage(
            root,
            name,
            path.dirname(require.resolve(`${name}/package.json`))
        )
    return root
}

test.each(['css', 'pcss'])(
    'Vite serves the committed %s entry before native CSS processing',
    async (extension) => {
        const file = `src/app.${extension}`
        const root = project({
            'tx.config.ts': `export default { entries: { app: { css: './${file}', include: ['./src/**/*.js'] } } }\n`,
            [file]: ENTRY,
            'src/main.js': `import './app.${extension}'; import styles from './other.module.pcss'; document.getElementById('app').className = 'p-37'; document.getElementById('app').dataset.module = styles.other\n`,
            'src/other.css': '.other { color: red; }\n',
            'src/other.module.pcss': '.other { color: red; }\n',
            'index.html':
                '<div id="app"></div><script type="module" src="/src/main.js"></script>',
        })
        const session = await Session.start({
            root,
            css: 'served',
            store: 'bypass',
        })
        let expected: string
        try {
            await session.apply([])
            expected = session.css('app')
            expect(expected).toContain('.p-37')
        } finally {
            await session.dispose()
        }
        const server = await createServer({
            root,
            configFile: false,
            logLevel: 'silent',
            plugins: tx(),
            server: { middlewareMode: true, hmr: false },
        })
        try {
            const container = server.environments.client.pluginContainer
            for (const query of ['', '?direct']) {
                const loaded = await container.load(
                    path.join(root, file) + query
                )
                expect(codeOf(loaded)).toBe(expected)
            }
            for (const query of ['?raw', '?url', '?inline'])
                expect(
                    codeOf(await container.load(path.join(root, file) + query))
                ).not.toBe(expected)
            expect(
                codeOf(await container.load(path.join(root, 'src/other.css')))
            ).not.toBe(expected)
            expect(
                codeOf(
                    await container.load(
                        path.join(root, 'src/other.module.pcss')
                    )
                )
            ).not.toBe(expected)
            const direct = await server.transformRequest('/' + file + '?direct')
            expect(direct?.code).toContain('.p-37')
            expect(direct?.code).not.toMatch(
                /@tailwind|@theme|@import\s+["']tailwindcss/u
            )
        } finally {
            await server.close()
        }
        await build({
            root,
            configFile: false,
            logLevel: 'silent',
            plugins: tx(),
        })
        const assets = path.join(root, 'dist/assets')
        const css = fs
            .readdirSync(assets)
            .filter((name) => name.endsWith('.css'))
            .map((name) => fs.readFileSync(path.join(assets, name), 'utf8'))
            .join('\n')
        expect(css).toContain('.p-37')
        expect(css).toMatch(/\.[\w-]*other[\w-]+\s*\{color:red/u)
        expect(css).not.toMatch(/@tailwind|@theme|@import\s+["']tailwindcss/u)
        const browser = await ChromiumWitness.launch()
        try {
            const elements = [{ id: 'app', className: 'p-37' }]
            const properties = ['padding-top']
            const oracle = await browser.computed(
                expected,
                elements,
                properties
            )
            expect(oracle.app?.['padding-top']).toBe('148px')
            expect(await browser.computed(css, elements, properties)).toEqual(
                oracle
            )
        } finally {
            await browser.close()
        }
    },
    180_000
)

test('webpack serves a configured PostCSS entry through the host CSS loader', async () => {
    const root = project({
        'tx.config.ts':
            "export default { entries: { app: { css: './src/app.pcss', include: ['./src/**/*.js'] } } }\n",
        'src/app.pcss': ENTRY,
        'src/main.js': "import './app.pcss'; export const value = 'p-37'\n",
    })
    const compiler = webpack({
        mode: 'development',
        devtool: false,
        context: root,
        entry: './src/main.js',
        output: { path: path.join(root, 'out'), filename: 'main.js' },
        module: {
            rules: [
                {
                    test: /\.pcss$/u,
                    use: [
                        require.resolve('style-loader'),
                        require.resolve('css-loader'),
                    ],
                },
            ],
        },
        plugins: [new TailwindXWebpackPlugin({ config: './tx.config.ts' })],
    })
    try {
        const stats = await new Promise<import('webpack').Stats>(
            (resolve, reject) =>
                compiler.run((error, result) => {
                    if (error) reject(error)
                    else if (result) resolve(result)
                    else reject(new Error('Webpack returned no stats'))
                })
        )
        expect(stats.toJson({ all: false, errors: true }).errors).toEqual([])
        const bundle = fs.readFileSync(path.join(root, 'out/main.js'), 'utf8')
        expect(bundle).toContain('.p-37')
    } finally {
        await new Promise<void>((resolve, reject) =>
            compiler.close((error) => (error ? reject(error) : resolve()))
        )
    }
}, 180_000)

test.each(['txt', 'module.css', 'module.pcss'])(
    'Vite refuses a configured %s entry it cannot serve as global CSS',
    async (extension) => {
        const root = project({
            'tx.config.ts': `export default { entries: { app: { css: './src/app.${extension}', include: ['./src/**/*.js'] } } }\n`,
            [`src/app.${extension}`]: ENTRY,
            'src/main.js': `import './app.${extension}'; export const value = 'p-37'\n`,
            'index.html': '<script type="module" src="/src/main.js"></script>',
        })
        await expect(
            build({
                root,
                configFile: false,
                logLevel: 'silent',
                plugins: tx(),
            })
        ).rejects.toMatchObject({
            errors: [
                {
                    diagnostic: {
                        code: 'TX0001',
                        entryId: 'app',
                        location: {
                            file: path.join(root, 'tx.config.ts'),
                            line: 1,
                            column: 1,
                        },
                    },
                },
            ],
        })
    },
    180_000
)
