import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { TxConfigInput } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { createServer } from 'vite'
import { describe, test, expect } from 'vitest'
import { tx } from '../vite/index.ts'

const SOURCE = `import { tx } from '@tailwind-x/core'
const s = tx.style({ padding: 'p-6' })
export const name = tx.className(s)
`
const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

for (const edge of EDGES)
    describe(
        `Vite object config on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('an independent live server honors its own config, types, routes and file edits', async () => {
                const root = edgeProject(edge, {
                    'tx.config.ts':
                        'throw new Error("the file config must not be evaluated")\n',
                    'src/bench.css': '@import "tailwindcss";\n',
                    'src/bench.ts': SOURCE,
                    '.tx/env.d.ts': '// app-owned types\n',
                })
                const store = path.join(root, 'node_modules/.cache/tailwind-x')
                fs.mkdirSync(store, { recursive: true })
                const sentinel = path.join(store, 'app-owned')
                fs.writeFileSync(sentinel, 'unchanged')
                const config: TxConfigInput = {
                    entries: {
                        app: {
                            css: './src/bench.css',
                            include: ['./src/bench.ts'],
                        },
                    },
                    typegen: { output: './.bench-types' },
                }
                const server = await createServer({
                    root,
                    configFile: false,
                    logLevel: 'silent',
                    plugins: [tx({ config, cacheMode: 'bypass' })],
                    server: {
                        host: '127.0.0.1',
                        port: 0,
                        ws: false,
                    },
                })
                try {
                    await server.listen()
                    const initial =
                        await server.transformRequest('/src/bench.ts')
                    assert.ok(initial)
                    assert.match(initial.code, /"p-6"/u)
                    const css = await server.transformRequest('/src/bench.css')
                    assert.ok(css?.code.includes('p-6'))
                    const file = path.join(root, 'src/bench.ts')
                    fs.writeFileSync(file, SOURCE.replace('p-6', 'p-8'))
                    server.watcher.emit('change', file)
                    await expect
                        .poll(
                            async () => {
                                const next =
                                    await server.transformRequest(
                                        '/src/bench.css'
                                    )
                                return (
                                    next?.code.includes('p-8') &&
                                    !next.code.includes('p-6')
                                )
                            },
                            { timeout: 60_000, interval: 200 }
                        )
                        .toBe(true)
                    const residual =
                        await server.transformRequest('/src/bench.ts')
                    assert.ok(residual)
                    assert.match(residual.code, /"p-8"/u)
                    await expect
                        .poll(
                            () =>
                                fs.existsSync(
                                    path.join(root, '.bench-types/env.d.ts')
                                ),
                            { timeout: 60_000 }
                        )
                        .toBe(true)
                    assert.equal(
                        fs.readFileSync(
                            path.join(root, '.tx/env.d.ts'),
                            'utf8'
                        ),
                        '// app-owned types\n'
                    )
                    assert.deepEqual(fs.readdirSync(store), ['app-owned'])
                    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'unchanged')
                } finally {
                    await server.close()
                }
            })
        }
    )
