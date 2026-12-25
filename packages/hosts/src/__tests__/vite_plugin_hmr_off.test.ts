/**
 * The Vite host with Vite's HMR off (session reference §14 Live): Vite calls no `hotUpdate`, so the plugin applies each
 * watcher event itself and invalidates the entry CSS and the changed residuals in every environment's module graph; a
 * CSS request waits for the events applied so far. With HMR on, the watcher's events reach the plugin through
 * `hotUpdate` alone.
 */
import assert from 'node:assert/strict'
import type { TxFileId } from '@tailwind-x/session'
import { EventEmitter } from 'node:events'
import type { FileChange } from '@tailwind-x/session'
import { describe, test } from 'vitest'
import type { HostSession, HostSessionRevision } from '../session_port.ts'
import { TxVitePlugin } from '../vite/vite_plugin.ts'

const ROOT = '/p'
const CSS = '/p/src/app.css'
const CARD = '/p/src/card.ts'
const OTHER = '/p/src/other.ts'

/** Each apply changes the card's residual, never the other module's; `gate` holds an apply until the test opens it. */
class EditedSession implements HostSession {
    readonly root = ROOT
    readonly config = { file: '/p/tx.config.ts' }
    readonly generatedRoot = '/p/.tx'
    current: HostSessionRevision | null = null
    readonly rejected = null
    readonly applies: FileChange[][] = []
    gate: Promise<void> = Promise.resolve()

    async apply(changes: readonly FileChange[]) {
        this.applies.push([...changes])
        await this.gate
        const edits = this.applies.length
        const revision: HostSessionRevision = {
            entries: new Map([
                [
                    'app',
                    {
                        spec: {
                            id: 'app',
                            css: CSS,
                            output: '/p/dist/app.css',
                        },
                        texts: new Map([
                            [CARD, 'card'],
                            [OTHER, 'other'],
                        ]),
                        inputs: new Set([CSS, CARD, OTHER]),
                        links: new Map(),
                        candidates: [],
                        css: '',
                        tailwind: { version: '4.3.5' },
                        linked: { packages: [] },
                        diagnostics: [],
                        program: {
                            files: new Map([
                                [CARD, { edits: [edits], runtime: [] }],
                                [OTHER, { edits: [], runtime: [] }],
                            ]),
                        },
                    },
                ],
            ]),
            diagnostics: [],
            stages: [],
            wallMs: 0,
        }
        this.current = revision
        return revision
    }

    async renderTypes() {}

    async afterCommit() {}

    css() {
        return `/* revision ${this.applies.length} */`
    }

    configuredEntries() {
        return [{ id: 'app', css: CSS }]
    }

    watchPlan() {
        return {
            files: [CSS as TxFileId],
            contexts: [
                {
                    root: ROOT as TxFileId,
                    directory: ROOT as TxFileId,
                    include: ['src/**/*', '.tx/**/*', '.tx-notes/**/*'],
                    exclude: [],
                },
            ],
        }
    }

    transform() {
        return null
    }

    async dispose() {}
}

/** One environment's module graph: a node per file, and the files the plugin invalidated. */
class Graph {
    readonly invalidated: string[] = []
    readonly #nodes = new Map(
        [CSS, CARD, OTHER].map((file) => [file, { file }])
    )

    getModulesByFile(file: string) {
        const node = this.#nodes.get(file)
        return node === undefined ? undefined : [node]
    }

    invalidateModule(node: { readonly file: string }) {
        this.invalidated.push(node.file)
    }
}

/** A plugin whose dev server has `server.hmr` set to `hmr` (absent: Vite's default, on), after its first commit. */
async function started(hmr?: boolean) {
    const session = new EditedSession()
    const plugin = new TxVitePlugin({}, async () => session)
    const hooks = Object.assign({}, ...plugin.plugins()) as unknown as {
        configResolved(config: unknown): void
        configureServer(server: unknown): void
        buildStart(this: unknown): Promise<void>
    }
    hooks.configResolved({ root: ROOT, command: 'serve' })
    const watcher = new EventEmitter()
    const graphs = { client: new Graph(), ssr: new Graph() }
    hooks.configureServer({
        config: { server: hmr === undefined ? {} : { hmr } },
        watcher,
        environments: {
            client: { moduleGraph: graphs.client },
            ssr: { moduleGraph: graphs.ssr },
        },
    })
    await hooks.buildStart.call({ environment: {} })
    return { session, plugin, watcher, graphs }
}

describe("the Vite host with Vite's HMR off", () => {
    test('a watcher event is applied; the entry CSS and the changed residual are invalidated in every environment', async () => {
        const { session, plugin, watcher, graphs } = await started(false)
        watcher.emit('change', CARD)
        await plugin.ready()
        assert.deepEqual(session.applies, [
            [],
            [{ file: CARD, kind: 'change' }],
        ])
        for (const graph of Object.values(graphs))
            assert.deepEqual(graph.invalidated.sort(), [CARD, CSS].sort())
    })

    test('a CSS request waits for the events applied so far', async () => {
        const { session, plugin, watcher } = await started(false)
        let open!: () => void
        session.gate = new Promise((resolve) => {
            open = resolve
        })
        watcher.emit('add', OTHER)
        let served = false
        const request = plugin.ready().then(() => {
            served = true
        })
        await new Promise((resolve) => setTimeout(resolve, 20))
        assert.equal(served, false, 'the request waits while the event applies')
        open()
        await request
        assert.deepEqual(session.applies.at(-1), [{ file: OTHER, kind: 'add' }])
        assert.equal(plugin.css('app'), '/* revision 2 */')
    })

    test('a file neither a module, CSS nor in the watch plan is not applied', async () => {
        const { session, plugin, watcher, graphs } = await started(false)
        watcher.emit('change', '/p/README.md')
        await plugin.ready()
        assert.deepEqual(session.applies, [[]])
        assert.deepEqual(graphs.client.invalidated, [])
    })

    test("TX's own writes under the generated root (its .tx/ types) are not applied; a sibling directory's are", async () => {
        const { session, plugin, watcher, graphs } = await started(false)
        watcher.emit('add', '/p/.tx/env.d.ts')
        watcher.emit('change', '/p/.tx/types/entries.d.ts')
        watcher.emit('unlink', '/p/.tx/types/app/schema.d.ts')
        watcher.emit('change', '/p/.tx-notes/a.ts')
        await plugin.ready()
        assert.deepEqual(session.applies, [
            [],
            [{ file: '/p/.tx-notes/a.ts', kind: 'change' }],
        ])
        // One applied event's invalidation (each apply changes the card's residual), not four.
        assert.deepEqual(graphs.client.invalidated.sort(), [CARD, CSS].sort())
    })

    test("with Vite's HMR on, the plugin adds no watcher listener", async () => {
        for (const hmr of [undefined, true]) {
            const { session, plugin, watcher } = await started(hmr)
            for (const event of ['add', 'change', 'unlink'])
                assert.equal(watcher.listenerCount(event), 0)
            watcher.emit('change', CARD)
            await plugin.ready()
            assert.deepEqual(session.applies, [[]])
        }
    })
})
