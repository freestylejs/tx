/**
 * The Vite host on Windows (session reference §14 Live): Vite spells every file with `/` (`C:/p/src/a.ts`), the session
 * as Node's `path` resolves it (`C:\p\src\a.ts`). The plugin, given Windows' path functions, compiles a module Vite
 * names, starts the session at the native root, and asks Vite's module graph for the changed modules and CSS in Vite's
 * spelling.
 */
import assert from 'node:assert/strict'
import type { TxFileId } from '@tailwind-x/session'
import path from 'node:path'
import type { FileChange } from '@tailwind-x/session'
import { describe, test } from 'vitest'
import type {
    HostSession,
    HostSessionOptions,
    HostSessionRevision,
} from '../session_port.ts'
import { TxVitePlugin } from '../vite/vite_plugin.ts'

const ROOT = 'C:\\p'
const CSS = 'C:\\p\\src\\styles.css'
const CARD = 'C:\\p\\src\\card.ts'

/** A session whose files are spelled as Node's `path` spells them on Windows; each apply bumps the card's residual. */
class WindowsSession implements HostSession {
    readonly root = ROOT
    readonly config = { file: 'C:\\p\\tx.config.ts' }
    readonly generatedRoot = 'C:\\p\\.tx'
    current: HostSessionRevision | null = null
    readonly rejected = null
    readonly applies: FileChange[][] = []
    #revision = 0

    async apply(changes: readonly FileChange[]) {
        this.applies.push([...changes])
        this.#revision += 1
        const text = 'card'
        this.current = {
            entries: new Map([
                [
                    'app',
                    {
                        spec: {
                            id: 'app',
                            css: CSS,
                            output: 'C:\\p\\dist\\app.css',
                        },
                        texts: new Map([[CARD, text]]),
                        inputs: new Set([CSS, CARD]),
                        links: new Map(),
                        candidates: [],
                        css: '',
                        tailwind: { version: '4.3.5' },
                        linked: { packages: [] },
                        diagnostics: [],
                        program: {
                            files: new Map([
                                [
                                    CARD,
                                    { edits: [this.#revision], runtime: [] },
                                ],
                            ]),
                        },
                    },
                ],
            ]),
            diagnostics: [],
            stages: [],
            wallMs: 0,
        }
        return this.current!
    }

    async renderTypes() {}

    async afterCommit() {}

    css(entry: string) {
        return `/* ${entry} */`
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
                    include: ['src/**/*'],
                    exclude: [],
                },
            ],
        }
    }

    transform(file: string, code?: string) {
        const text = this.current?.entries.get('app')?.texts.get(file)
        if (text === undefined || text !== code) return null
        return { code: `residual(${text})`, map: null }
    }

    async dispose() {}
}

describe('the Vite host on Windows', () => {
    test("a module Vite names with / compiles; a hot update finds the changed modules and CSS in Vite's graph", async () => {
        const session = new WindowsSession()
        const starts: HostSessionOptions[] = []
        const plugins = new TxVitePlugin(
            { config: 'tx.config.ts' },
            async (options) => {
                starts.push(options)
                return session
            },
            path.win32
        ).plugins()
        const hooks = Object.assign({}, ...plugins) as unknown as {
            configResolved(config: unknown): void
            buildStart(this: unknown): Promise<void>
            transform(
                this: unknown,
                code: string,
                id: string
            ): Promise<{ code: string } | null>
            hotUpdate(
                this: unknown,
                options: unknown
            ): Promise<{ file: string }[] | undefined>
        }
        // Vite resolves its root and module ids with `/` on Windows too.
        hooks.configResolved({ root: 'C:/p', command: 'serve' })
        const graph = new Map(
            ['C:/p/src/card.ts', 'C:/p/src/styles.css'].map((file) => [
                file,
                { file },
            ])
        )
        const environment = {
            moduleGraph: {
                getModulesByFile: (file: string) => {
                    const node = graph.get(file)
                    return node === undefined ? undefined : [node]
                },
            },
        }
        const context = { environment }
        await hooks.buildStart.call(context)
        assert.deepEqual(starts, [
            { root: ROOT, configFile: 'C:\\p\\tx.config.ts' },
        ])

        const compiled = await hooks.transform.call(
            context,
            'card',
            'C:/p/src/card.ts'
        )
        assert.equal(compiled?.code, 'residual(card)')

        const affected = await hooks.hotUpdate.call(context, {
            file: 'C:/p/src/card.ts',
            timestamp: 1,
            type: 'update',
            modules: [graph.get('C:/p/src/card.ts')],
        })
        assert.deepEqual(session.applies.at(-1), [
            { file: CARD, kind: 'change' },
        ])
        assert.deepEqual((affected ?? []).map((node) => node.file).sort(), [
            'C:/p/src/card.ts',
            'C:/p/src/styles.css',
        ])

        // TX's own write under the generated root (C:\p\.tx), spelled with `/` by Vite, is never an edit.
        const applied = session.applies.length
        const owned = await hooks.hotUpdate.call(context, {
            file: 'C:/p/.tx/env.d.ts',
            timestamp: 2,
            type: 'create',
            modules: [],
        })
        assert.equal(owned, undefined)
        assert.equal(session.applies.length, applied)
    })
})
