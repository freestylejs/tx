import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Session } from '@tailwind-x/session'
import { linkPackage, tempProject } from '@tailwind-x/testkit'
import { createServer } from 'vite'
import { expect, test } from 'vitest'
import { tx } from '../vite/index.ts'
import { servedOrigin } from './support/served_origin.ts'
import {
    OBSERVER_KEY,
    type ObservedEnd,
    type TxViteObserver,
} from '../vite/observer.ts'

const require = createRequire(import.meta.url)
const config = (candidate: string, css = 'app.css') =>
    `export default { entries: { app: { css: './src/${css}', include: ['./src/**/*.js'], cssCandidates: ['${candidate}'] } } }\n`

test.each([true, false])(
    'a real Vite watcher swaps a whole validated config with HMR %s',
    async (hmr) => {
        const root = tempProject({
            'package.json': '{"type":"module"}',
            'tx.config.ts': config('p-4'),
            'src/app.css': '@import "tailwindcss" source(none);\n',
            'src/next.css': '@import "tailwindcss" source(none);\n',
            'src/main.js': 'export const value = "m-13"\n',
        })
        for (const name of ['tailwindcss', '@tailwindcss/oxide'])
            linkPackage(
                root,
                name,
                path.dirname(require.resolve(`${name}/package.json`))
            )
        const ends: ObservedEnd[] = []
        const observer: TxViteObserver = { end: (event) => ends.push(event) }
        const options = { config: 'tx.config.ts', [OBSERVER_KEY]: observer }
        const server = await createServer({
            root,
            configFile: false,
            logLevel: 'silent',
            plugins: tx(options),
            server: { host: '127.0.0.1', port: 0, hmr },
        })
        const get = async (file: string) => {
            const response = await fetch(
                `${servedOrigin(server)}/src/${file}?direct`,
                { headers: { accept: 'text/css' } }
            )
            expect(response.status).toBe(200)
            return response.text()
        }
        const fresh = async () => {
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
        const edit = async (value: string) => {
            const count = ends.length
            fs.writeFileSync(path.join(root, 'tx.config.ts'), value)
            await expect
                .poll(() => ends.length, { timeout: 60_000, interval: 100 })
                .toBeGreaterThan(count)
            return ends.at(-1)
        }
        try {
            await server.listen()
            const before = await get('app.css')
            expect(before).toContain('.p-4')
            const committedCss = async (file: string) => {
                const loaded =
                    await server.environments.client.pluginContainer.load(
                        path.join(root, 'src', file) + '?direct'
                    )
                return typeof loaded === 'string' ? loaded : loaded?.code
            }
            expect(await committedCss('app.css')).toBe(await fresh())
            const next = await edit(config('p-8', 'next.css'))
            expect(next?.status).toBe('committed')
            expect(await committedCss('next.css')).toBe(await fresh())
            const good = await get('next.css')
            expect(good).toContain('.p-8')
            expect(good).not.toContain('.p-4')
            const failed = await edit(
                'export default { entries: { app: { css: 37 } } }\n'
            )
            expect(failed?.status).toBe('failed')
            expect(await get('next.css')).toBe(good)
            const repaired = await edit(config('p-12', 'next.css'))
            expect(repaired?.status).toBe('committed')
            expect(await committedCss('next.css')).toBe(await fresh())
            expect(await get('next.css')).toContain('.p-12')
        } finally {
            await server.close()
        }
    },
    300_000
)

test.each([true, false])(
    'real Vite watch matches discovery for non-module source files with HMR %s',
    async (hmr) => {
        const root = tempProject({
            'package.json': '{"type":"module"}',
            'tx.config.ts': `import path from 'node:path'; export default { entries: { app: { css: './src/app.css', include: [path.join(import.meta.dirname, 'src/**/*.{js,html}')], exclude: ['./src/excluded/**'] } } }`,
            'src/app.css': '@import "tailwindcss" source(none);\n',
            'src/main.js': 'export const value = "p-4"\n',
            'src/excluded/ignore.html': '<div class="m-41"></div>',
        })
        for (const name of ['tailwindcss', '@tailwindcss/oxide'])
            linkPackage(
                root,
                name,
                path.dirname(require.resolve(`${name}/package.json`))
            )
        const ends: ObservedEnd[] = []
        const observer: TxViteObserver = { end: (event) => ends.push(event) }
        const server = await createServer({
            root,
            configFile: false,
            logLevel: 'silent',
            plugins: tx({ [OBSERVER_KEY]: observer } as { config?: string }),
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
        const settle = async (
            edit: () => void,
            status: ObservedEnd['status'] = 'committed'
        ) => {
            const count = ends.length
            edit()
            await expect
                .poll(() => ends.length, { timeout: 60_000, interval: 100 })
                .toBeGreaterThan(count)
            expect(ends.at(-1)?.status).toBe(status)
        }
        const compare = async () => {
            const session = await Session.start({
                root,
                css: 'served',
                store: 'bypass',
            })
            try {
                await session.apply([])
                const loaded =
                    await server.environments.client.pluginContainer.load(
                        path.join(root, 'src/app.css') + '?direct'
                    )
                expect(typeof loaded === 'string' ? loaded : loaded?.code).toBe(
                    session.css('app')
                )
            } finally {
                await session.dispose()
            }
        }
        try {
            await server.listen()
            expect(await css()).toContain('.p-4')
            const count = ends.length
            fs.writeFileSync(
                path.join(root, 'src/excluded/ignore.html'),
                '<div class="m-42"></div>'
            )
            fs.writeFileSync(
                path.join(root, 'src/unused.json'),
                '{"class":"m-43"}'
            )
            await sleep(1000)
            expect(ends.length).toBe(count)
            const html = path.join(root, 'src/new.html')
            await settle(() =>
                fs.writeFileSync(html, '<div class="p-8"></div>')
            )
            expect(await css()).toContain('.p-8')
            await compare()
            await settle(() =>
                fs.writeFileSync(html, '<div class="p-12"></div>')
            )
            expect(await css()).toContain('.p-12')
            expect(await css()).not.toContain('.p-8')
            await compare()
            await settle(() => fs.unlinkSync(html))
            expect(await css()).not.toContain('.p-12')
            await compare()
            const good = await css()
            const file = path.join(root, 'src/app.css')
            await settle(
                () =>
                    fs.appendFileSync(file, '@import "./nested/theme.css";\n'),
                'failed'
            )
            expect(await css()).toBe(good)
            await settle(() => {
                fs.mkdirSync(path.join(root, 'src/nested'))
                fs.writeFileSync(
                    path.join(root, 'src/nested/theme.css'),
                    ':root { --proof: 42; }\n'
                )
            })
            expect(await css()).toContain('--proof')
            await compare()
        } finally {
            await server.close()
        }
    },
    300_000
)
