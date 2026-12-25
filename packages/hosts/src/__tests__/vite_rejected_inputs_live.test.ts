import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Session } from '@tailwind-x/session'
import { edgeProject } from '@tailwind-x/testkit'
import { createServer } from 'vite'
import { expect, test } from 'vitest'
import { tx } from '../vite/index.ts'
import { servedOrigin } from './support/served_origin.ts'
import {
    OBSERVER_KEY,
    type ObservedEnd,
    type TxViteObserver,
} from '../vite/observer.ts'

const config = (dir: string) =>
    'export default { entries: { app: { css: "./app.css", include: ["./' +
    dir +
    '/**/*.ts"] } } }\n'
const paths = (target: string) =>
    JSON.stringify({
        compilerOptions: { paths: { '@design': ['./src/' + target + '.ts'] } },
    })
const CONSUMER =
    'import { tx } from "@tailwind-x/core"; import { card } from "@design"; export const shown = tx.className(card);\n'

test.each([true, false])(
    'Vite retains rejected successor inputs with HMR %s',
    async (hmr) => {
        const root = edgeProject('4.3.5', {
            'tx.config.ts': config('legacy'),
            'app.css': '@import "tailwindcss" source(none);\n',
            'legacy/main.ts': 'export const raw = "p-4"\n',
            'tsconfig.json': paths('old'),
            'src/old.ts': 'export const retired = 1\n',
            'src/new.ts':
                'import { tx } from "@tailwind-x/core"; export const card = tx.style({ padding: "p-8" });\n',
            'src/consumer.ts': CONSUMER,
        })
        const ends: ObservedEnd[] = []
        const observer: TxViteObserver = { end: (event) => ends.push(event) }
        const options = { config: 'tx.config.ts', [OBSERVER_KEY]: observer }
        const consumer = path.join(root, 'src/consumer.ts')
        let residual: string | undefined
        const server = await createServer({
            root,
            configFile: false,
            logLevel: 'silent',
            // Capture the TX residual at the delivery boundary, before Vite's native TS transforms.
            plugins: [
                ...tx(options),
                {
                    name: 'capture-residual',
                    enforce: 'pre',
                    transform(code, id) {
                        if (id === consumer) residual = code
                        return null
                    },
                },
            ],
            optimizeDeps: { noDiscovery: true, include: [] },
            server: { host: '127.0.0.1', port: 0, hmr },
        })
        const css = async () => {
            const response = await fetch(
                servedOrigin(server) + '/app.css?direct',
                { headers: { accept: 'text/css' } }
            )
            expect(response.status).toBe(200)
            return response.text()
        }
        const settle = async (
            edit: () => void,
            status: ObservedEnd['status']
        ) => {
            const count = ends.length
            edit()
            await expect
                .poll(() => ends.length, { timeout: 60_000, interval: 100 })
                .toBeGreaterThan(count)
            expect(ends.at(-1)?.status).toBe(status)
        }
        const fresh = () =>
            Session.start({ root, css: 'served', store: 'bypass' })
        try {
            await server.listen()
            const before = await css()
            expect(before).toContain('.p-4')
            await settle(
                () =>
                    fs.writeFileSync(
                        path.join(root, 'tx.config.ts'),
                        config('src')
                    ),
                'failed'
            )
            expect(await css()).toBe(before)
            const failed = await fresh()
            try {
                const revision = await failed.build()
                expect(revision.diagnostics.map(({ code }) => code)).toContain(
                    'TX1006'
                )
                const rejection = ends.at(-1)
                if (rejection?.status !== 'failed')
                    throw new Error('Missing rejected successor')
                expect(rejection.refused?.diagnostics).toEqual(
                    revision.diagnostics
                )
                expect(rejection.committed?.entries[0]?.css).toContain('.p-4')
            } finally {
                await failed.dispose()
            }
            const count = ends.length
            fs.writeFileSync(path.join(root, 'unrelated.txt'), 'not an input')
            await sleep(1000)
            expect(ends.length).toBe(count)
            await settle(
                () =>
                    fs.writeFileSync(
                        path.join(root, 'tsconfig.json'),
                        paths('new')
                    ),
                'committed'
            )
            const oracle = await fresh()
            try {
                await oracle.apply([])
                const container = server.environments.client.pluginContainer
                const loaded = await container.load(
                    path.join(root, 'app.css') + '?direct'
                )
                expect(typeof loaded === 'string' ? loaded : loaded?.code).toBe(
                    oracle.css('app')
                )
                const transformed =
                    await server.transformRequest('/src/consumer.ts')
                expect(transformed?.code).toContain('p-8')
                expect(residual).toBe(
                    oracle.transform(consumer, CONSUMER)?.code
                )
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
