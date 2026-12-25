/**
 * Live tier: a Vite dev server whose first revision fails (session reference §14 Live), on the Tailwind edges. With no
 * committed revision, a module the session would compile, and the entry's CSS, fail their requests with the kept TX
 * diagnostic (Vite's overlay) instead of serving the authoring call raw; a module the session does not compile passes.
 * The next valid edit in the same server serves compiled code, and a later rejected edit fails as it did before.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { createServer, defaultClientConditions, type ViteDevServer } from 'vite'
import { describe, test } from 'vitest'
import { tx } from '../vite/index.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const RUNTIME = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../runtime'
)

const card = (padding: string) =>
    `import { tx } from '@tailwind-x/core'\n\nconst s = tx.style({ padding: '${padding}' })\nexport const props = tx.props(s)\n`

function projectOn(edge: Edge): string {
    const root = edgeProject(edge, {
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
        'src/app.css': '@import "tailwindcss";\n',
        'src/card.ts': card('p-tx-absent'),
        'other/plain.ts': `export const plain = 'not compiled'\n`,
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

/** The message a request fails with, or `null` when it was served. */
async function failureOf(
    server: ViteDevServer,
    url: string
): Promise<string | null> {
    try {
        await server.transformRequest(url)
        return null
    } catch (error) {
        return error instanceof Error ? error.message : String(error)
    }
}

/** Polls until `done` holds or a minute passes. */
async function until(done: () => Promise<boolean>, what: string) {
    const deadline = Date.now() + 60_000
    while (!(await done()) && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 100))
    assert.ok(await done(), what)
}

for (const edge of EDGES)
    describe(`Vite with a failed first revision on Tailwind ${edge}`, () => {
        test('owned requests fail with the kept diagnostic; a valid edit recovers; a rejected one fails', async () => {
            const root = projectOn(edge)
            const server = await createServer({
                root,
                configFile: false,
                logLevel: 'silent',
                plugins: [tx()],
                resolve: {
                    conditions: [
                        '@tailwind-x/source',
                        ...defaultClientConditions,
                    ],
                },
                server: { middlewareMode: true, ws: false },
            })
            try {
                assert.match(
                    (await failureOf(server, '/src/card.ts')) ?? 'served',
                    /TX1202: /u,
                    'the module fails with the first revision diagnostic'
                )
                assert.match(
                    (await failureOf(server, '/src/app.css')) ?? 'served',
                    /TX1202: /u,
                    'the entry CSS fails with it too'
                )
                const plain = await server.transformRequest('/other/plain.ts')
                assert.match(plain!.code, /not compiled/u)

                const file = path.join(root, 'src/card.ts')
                fs.writeFileSync(file, card('p-4'))
                server.watcher.emit('change', file)
                await until(
                    async () =>
                        (await failureOf(server, '/src/card.ts')) === null,
                    'the valid edit commits'
                )
                const compiled = await server.transformRequest('/src/card.ts')
                assert.doesNotMatch(compiled!.code, /tx\.style\(/u)
                assert.match(compiled!.code, /p-4/u)
                const css = await server.transformRequest('/src/app.css')
                assert.ok(css!.code.includes('.p-4'), 'the CSS is served')

                fs.writeFileSync(file, card('p-tx-absent'))
                server.watcher.emit('change', file)
                await until(
                    async () =>
                        /TX1202: /u.test(
                            (await failureOf(server, '/src/card.ts')) ?? ''
                        ),
                    'the rejected edit fails its module'
                )
                const kept = await server.transformRequest('/src/app.css')
                assert.ok(
                    kept!.code.includes('.p-4'),
                    'the committed CSS stays'
                )
            } finally {
                await server.close()
            }
        }, 180_000)
    })
