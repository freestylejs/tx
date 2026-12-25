import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { InputMatcher, Session } from '@tailwind-x/session'
import { edgeProject, linkPackage } from '@tailwind-x/testkit'
import { createServer } from 'vite'
import { expect, test } from 'vitest'
import { tx } from '../vite/index.ts'
import { servedOrigin } from './support/served_origin.ts'
import {
    OBSERVER_KEY,
    type ObservedEnd,
    type TxViteObserver,
} from '../vite/observer.ts'

const config = (dirs: string[]) =>
    `export default { entries: { app: { css: "./app.css", include: ${JSON.stringify(dirs)} } } }\n`
const manifest = (target: string) =>
    JSON.stringify({
        name: '@proof/design',
        type: 'module',
        exports: { '.': './' + target + '.ts' },
    })
const code =
    'import { tx } from "@tailwind-x/core"; import { card } from "@proof/design"; export const shown = tx.className(card);\n'

test.each([true, false])(
    'Vite recovers a rejected workspace exports successor from the real manifest event (HMR %s)',
    async (hmr) => {
        const root = edgeProject('4.3.5', {
            'tx.config.ts': config(['./legacy/**/*.ts']),
            'app.css': '@import "tailwindcss" source(none);\n',
            'legacy/main.ts': 'export const raw = "p-4"\n',
            'src/consumer.ts': code,
            'workspace/design/package.json': manifest('old'),
            'workspace/design/old.ts': 'export const retired = 1\n',
            'workspace/design/new.ts':
                'import { tx } from "@tailwind-x/core"; export const card = tx.style({ padding: "p-8" });\n',
        })
        const real = path.join(root, 'workspace/design/package.json')
        const link = path.join(root, 'node_modules/@proof/design/package.json')
        const consumer = path.join(root, 'src/consumer.ts')
        linkPackage(root, '@proof/design', path.dirname(real))
        expect(fs.realpathSync(link)).toBe(real)
        const events: string[] = []
        const ends: ObservedEnd[] = []
        const observer: TxViteObserver = { end: (event) => ends.push(event) }
        const options = { config: 'tx.config.ts', [OBSERVER_KEY]: observer }
        let residual: string | undefined
        const server = await createServer({
            root,
            configFile: false,
            logLevel: 'silent',
            plugins: [
                ...tx(options),
                {
                    name: 'capture-residual',
                    enforce: 'pre',
                    transform(text, id) {
                        if (id === consumer) residual = text
                        return null
                    },
                },
            ],
            optimizeDeps: { noDiscovery: true, include: [] },
            server: { host: '127.0.0.1', port: 0, hmr },
        })
        server.watcher.on('change', (file) => events.push(file))
        const css = async () => {
            const response = await fetch(
                servedOrigin(server) + '/app.css?direct',
                {
                    headers: { accept: 'text/css' },
                }
            )
            expect(response.status).toBe(200)
            return response.text()
        }
        const open = () =>
            Session.start({ root, css: 'served', store: 'bypass' })
        try {
            await server.listen()
            const before = await css()
            expect(before).toContain('.p-4')
            const count = ends.length
            fs.writeFileSync(
                path.join(root, 'tx.config.ts'),
                config(['./src/**/*.ts', './workspace/**/*.ts'])
            )
            await expect
                .poll(() => ends.length, { timeout: 60_000, interval: 100 })
                .toBeGreaterThan(count)
            const refusal = ends.at(-1)
            if (refusal?.status !== 'failed')
                throw new Error('Missing rejected successor')
            expect(await css()).toBe(before)
            const rejected = await open()
            let inputs: InputMatcher
            try {
                const revision = await rejected.build()
                expect(
                    revision.diagnostics.map((diagnostic) => diagnostic.code)
                ).toContain('TX1006')
                expect(refusal.refused?.diagnostics).toEqual(
                    revision.diagnostics
                )
                inputs = new InputMatcher(rejected.watchPlan())
            } finally {
                await rejected.dispose()
            }
            const failedCount = ends.length
            fs.writeFileSync(path.join(root, 'unrelated.txt'), 'not an input')
            await sleep(1000)
            expect(ends.length).toBe(failedCount)
            const eventCount = events.length
            fs.writeFileSync(real, manifest('new'))
            await expect
                .poll(() => events.slice(eventCount).includes(real), {
                    timeout: 20_000,
                })
                .toBe(true)
            const oracle = await open()
            try {
                await oracle.apply([])
                expect(oracle.css('app')).toContain('.p-8')
                await expect
                    .poll(() => ends.length, { timeout: 30_000, interval: 100 })
                    .toBeGreaterThan(failedCount)
                expect(ends.at(-1)?.status).toBe('committed')
                expect(inputs.admits(real)).toBe(true)
                expect(inputs.admits(link)).toBe(true)
                expect(inputs.admits(path.join(root, 'unrelated.txt'))).toBe(
                    false
                )
                const loaded =
                    await server.environments.client.pluginContainer.load(
                        path.join(root, 'app.css') + '?direct'
                    )
                expect(typeof loaded === 'string' ? loaded : loaded?.code).toBe(
                    oracle.css('app')
                )
                await server.transformRequest('/src/consumer.ts')
                expect(residual).toBe(oracle.transform(consumer, code)?.code)
                expect(await css()).toContain('.p-8')
            } finally {
                await oracle.dispose()
            }
        } finally {
            await server.close()
        }
    },
    240_000
)
