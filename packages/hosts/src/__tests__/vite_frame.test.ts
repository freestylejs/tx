/**
 * The Vite Frame over a hand-built `proposed` result (session reference §14, Frame): the fragment, the absent live
 * plugins, every refusal of the §14 table, the load-time transform against an earlier plugin, CSS routing from
 * `proposal.routes`, and errors framed from the batch's bytes. The real proposal is `vite_frame_live.test.ts`'s.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import type { TxProposal, TxTransformRequest } from '@tailwind-x/session'
import {
    createServer,
    type InlineConfig,
    mergeConfig,
    type Plugin,
    resolveConfig,
} from 'vite'
import { afterEach, describe, test } from 'vitest'
import type { HostSessionOptions } from '../session_port.ts'
import { tailwindXFrame } from '../vite/frame.ts'
import { TxVitePlugin } from '../vite/vite_plugin.ts'

type Proposed = Extract<TxProposal, { readonly kind: 'proposed' }>

const TX0001 = /TX0001/u
const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
    for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

/** A project on disk: two modules and the entry's CSS; the batch edits `a.ts`. */
function project() {
    const root = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'tx-frame-'))
    )
    const write = (file: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        fs.writeFileSync(path.join(root, file), text)
    }
    write('src/a.ts', 'export const a = "disk"\n')
    write('src/b.ts', 'export const b = "disk"\n')
    write('src/plain.ts', 'export const plain = "disk"\n')
    write('app.css', '@import "tailwindcss";\n')
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
    const file = (name: string) => path.join(root, name)
    const transforms: TxTransformRequest[] = []
    const proposal: Proposed = {
        kind: 'proposed',
        baseRevision: 'r1' as never,
        revision: 'r2' as never,
        warnings: [],
        routes: [
            {
                entryId: 'app',
                cssEntry: file('app.css') as never,
                linkedPackages: [],
            },
        ],
        css: (entry) => `/* ${entry} proposed */`,
        transform(request) {
            transforms.push(request)
            if (request.file === file('src/plain.ts')) return null
            if (request.source.includes('moved'))
                throw new TxError('TX0001', `${request.file} moved on disk`)
            if (request.source.includes('broken'))
                throw new TxError('TX1201', '"bg-nope" is not a utility', {
                    location: { file: request.file, line: 2, column: 5 },
                })
            return {
                code: `export const residual = ${JSON.stringify(request.source)}\n`,
                map: null,
            } as never
        },
        evidence: () => null,
    }
    const batch = {
        changes: [
            {
                kind: 'update' as const,
                file: file('src/a.ts'),
                source: 'export const a = "batch"\n',
            },
            {
                kind: 'update' as const,
                file: file('src/plain.ts'),
                source: 'export const plain = "batch"\n',
            },
        ],
    }
    const cacheDir = path.join(root, 'node_modules/.frame-cache')
    return { root, file, proposal, batch, transforms, cacheDir }
}

/** The app's live plugins over a session factory that records each start. */
function app(starts: HostSessionOptions[]): Plugin[] {
    return new TxVitePlugin({}, async (options) => {
        starts.push(options)
        throw new Error('no session starts under a Frame')
    }).plugins()
}

function frameConfig(
    setup: ReturnType<typeof project>,
    extra: InlineConfig = {},
    plugins: Plugin[] = []
): InlineConfig {
    return mergeConfig(
        {
            root: setup.root,
            configFile: false,
            logLevel: 'silent',
            optimizeDeps: { noDiscovery: true },
            plugins,
            ...extra,
        },
        {
            cacheDir: setup.cacheDir,
            ...tailwindXFrame({
                proposal: setup.proposal,
                batch: setup.batch,
            }),
        }
    )
}

async function served(config: InlineConfig) {
    const server = await createServer(config)
    cleanups.push(() => server.close())
    return server
}

describe('tailwindXFrame()', () => {
    test('returns the key and the three Frame plugins', () => {
        const setup = project()
        const frame = tailwindXFrame(setup)
        assert.deepEqual(frame.tailwindXFrame, { protocol: 1 })
        assert.deepEqual(
            frame.plugins.map((plugin) => plugin.name),
            [
                'tailwind-x:frame:server',
                'tailwind-x:frame:source',
                'tailwind-x:frame:css',
            ]
        )
    })

    test('refuses a result that is not proposed, and a batch that is not updates of absolute files', () => {
        const { proposal, batch } = project()
        const stale = { kind: 'stale', baseRevision: 'r', cause: 'overtaken' }
        assert.throws(
            () => tailwindXFrame({ proposal: stale, batch } as never),
            TX0001
        )
        for (const changes of [
            undefined,
            [{ kind: 'create', file: '/a.ts', source: '' }],
            [{ kind: 'update', file: '/a.ts' }],
        ])
            assert.throws(
                () => tailwindXFrame({ proposal, batch: { changes } } as never),
                TX0001
            )
        assert.throws(
            () =>
                tailwindXFrame({
                    proposal,
                    batch: {
                        changes: [
                            { kind: 'update', file: 'src/a.ts', source: '' },
                        ],
                    },
                }),
            /TX0001.*absolute/u
        )
    })
})

describe('a Vite config that declares a Frame', () => {
    test('drops the live plugins before any hook, so no session starts', async () => {
        const setup = project()
        const starts: HostSessionOptions[] = []
        const live = app(starts)
        assert.deepEqual(
            live.map((plugin) => plugin.name),
            ['tailwind-x:compiler', 'tailwind-x:css']
        )
        for (const plugin of live) {
            const apply = plugin.apply as (config: object) => boolean
            assert.equal(apply({}), true)
            assert.equal(apply({ tailwindXFrame: { protocol: 1 } }), false)
            assert.equal(apply({ tailwindXFrame: { protocol: 2 } }), false)
        }
        const server = await served(frameConfig(setup, {}, live))
        const names = server.config.plugins.map((plugin) => plugin.name)
        assert.ok(!names.includes('tailwind-x:compiler'))
        assert.ok(!names.includes('tailwind-x:css'))
        assert.ok((await server.transformRequest('/app.css'))!.code)
        assert.deepEqual(starts, [])
    })

    test('turns watch and HMR off in place, even under an app server block', async () => {
        const setup = project()
        const server = await served(
            frameConfig(setup, {
                server: { watch: { usePolling: false }, hmr: true },
            })
        )
        assert.equal(server.config.server.watch, null)
        assert.equal(server.config.server.hmr, false)
    })

    test('refuses a build, watch or HMR turned back on, and no or the default cacheDir', async () => {
        const setup = project()
        await assert.rejects(resolveConfig(frameConfig(setup), 'build'), TX0001)
        const watch: Plugin = {
            name: 'turns-watch-on',
            enforce: 'post',
            config: () => ({ server: { watch: {} } }),
        }
        // Listed after the Frame, so its config hook runs after the Frame's.
        await assert.rejects(
            resolveConfig(
                mergeConfig(frameConfig(setup), { plugins: [watch] }),
                'serve'
            ),
            TX0001
        )
        const hmr: Plugin = {
            name: 'turns-hmr-on',
            configResolved(resolved) {
                ;(resolved.server as { hmr: unknown }).hmr = true
            },
        }
        await assert.rejects(
            resolveConfig(frameConfig(setup, {}, [hmr]), 'serve'),
            TX0001
        )
        const frame = tailwindXFrame(setup)
        for (const cacheDir of [
            undefined,
            'node_modules/.vite',
            path.join(setup.root, 'node_modules/.vite'),
            '.vite',
        ])
            await assert.rejects(
                resolveConfig(
                    {
                        root: setup.root,
                        configFile: false,
                        logLevel: 'silent',
                        ...frame,
                        ...(cacheDir === undefined ? {} : { cacheDir }),
                    },
                    'serve'
                ),
                /TX0001.*cacheDir/u,
                String(cacheDir)
            )
    })

    test('refuses any other tailwind-x: plugin and a second Frame', async () => {
        const setup = project()
        const older: Plugin = { name: 'tailwind-x:compiler', enforce: 'pre' }
        await assert.rejects(
            resolveConfig(frameConfig(setup, {}, [older]), 'serve'),
            /TX0001.*tailwind-x:compiler/u
        )
        const second = tailwindXFrame(setup)
        await assert.rejects(
            resolveConfig(frameConfig(setup, {}, second.plugins), 'serve'),
            /TX0001.*more than one Frame/u
        )
    })
})

describe('what a Frame serves', () => {
    test('a batch file through the proposal, before an earlier plugin transforms it', async () => {
        const setup = project()
        const seen: string[] = []
        const earlier: Plugin = {
            name: 'earlier',
            enforce: 'pre',
            transform(code, id) {
                if (id === setup.file('src/a.ts')) seen.push(code)
                return null
            },
        }
        const server = await served(frameConfig(setup, {}, [earlier]))
        const a = await server.transformRequest('/src/a.ts')
        assert.match(a!.code, /residual = "export const a = \\"batch\\"\\n"/u)
        assert.deepEqual(seen, [
            'export const residual = "export const a = \\"batch\\"\\n"\n',
        ])
        // Outside the batch: the disk's bytes, through the proposal.
        const b = await server.transformRequest('/src/b.ts')
        assert.match(b!.code, /residual = "export const b = \\"disk\\"\\n"/u)
        assert.deepEqual(
            setup.transforms.map((request) => [
                path.relative(setup.root, request.file),
                request.sourceMap,
            ]),
            [
                ['src/a.ts', true],
                ['src/b.ts', true],
            ]
        )
    })

    test('a batch file TX does not transform is served its batch bytes', async () => {
        const setup = project()
        const server = await served(frameConfig(setup))
        const plain = await server.transformRequest('/src/plain.ts')
        assert.match(plain!.code, /"batch"/u)
    })

    test("an entry's CSS from proposal.routes and proposal.css", async () => {
        const setup = project()
        const server = await served(frameConfig(setup))
        const css = await server.transformRequest('/app.css')
        assert.match(css!.code, /app proposed/u)
    })

    test('refuses ?raw, ?url and ?inline of a batch file and ?url of a CSS entry; other files keep them', async () => {
        const setup = project()
        const server = await served(frameConfig(setup))
        for (const id of [
            '/src/a.ts?raw',
            '/src/a.ts?url',
            '/src/a.ts?inline',
            '/app.css?url',
        ])
            await assert.rejects(server.transformRequest(id), TX0001, id)
        assert.match(
            (await server.transformRequest('/src/b.ts?raw'))!.code,
            /disk/u
        )
    })

    test("the proposal's refusal for a file outside the batch reaches the request", async () => {
        const setup = project()
        fs.writeFileSync(setup.file('src/b.ts'), 'export const b = "moved"\n')
        const server = await served(frameConfig(setup))
        await assert.rejects(server.transformRequest('/src/b.ts'), TX0001)
    })

    test("an error's frame shows the batch's bytes, never the disk's", async () => {
        const setup = project()
        const broken = {
            ...setup,
            batch: {
                changes: [
                    {
                        kind: 'update' as const,
                        file: setup.file('src/a.ts'),
                        source: 'const one = 1\nconst broken = "batch line"\n',
                    },
                ],
            },
        }
        const server = await served(frameConfig(broken))
        await assert.rejects(
            server.transformRequest('/src/a.ts'),
            (error: { message: string; frame?: string }) => {
                assert.match(
                    error.message,
                    /^TX1201: "bg-nope" is not a utility/u
                )
                assert.match(error.frame ?? '', /^ {2}at src\/a\.ts:2:5$/mu)
                assert.match(
                    error.frame ?? '',
                    /\|  const broken = "batch line"/u
                )
                assert.doesNotMatch(error.frame ?? '', /disk/u)
                return true
            }
        )
    })
})
