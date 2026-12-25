// One session's dev server: the real Vite dev server with the packed
// `@tailwind-x/core/vite` plugin and `@vitejs/plugin-react`, in a project outside
// the workspace. It writes the developer's edits to the project's files and
// lets Vite's watcher and the plugin do the rest; it reports what the engine
// did through the plugin's observer, and serves nothing the engine did not
// produce.
import {
    lstat,
    mkdir,
    readFile,
    realpath,
    rm,
    writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Plugin, ViteDevServer, createServer } from 'vite'
import type react from '@vitejs/plugin-react'
import type tx from '@tailwind-x/core/vite'
import type { ServerMessage } from '../shared/protocol.ts'
import { EDITABLE_FILE } from '../shared/protocol.ts'
import { deliveredCss } from './delivered_css.ts'
import { GeneratedTree } from './generated_tree.ts'
import { readInstalled } from './installed.ts'
import { SessionObserver } from './observer.ts'
import { OBSERVER_KEY, type ObservedOptions } from './observer_types.ts'
import { previewClientSource } from './preview_client.ts'
import { ObservedReader, ProjectPaths } from './revision_view.ts'
import type { WorkerRequest } from './worker_protocol.ts'

export interface WorkerOptions {
    readonly root: string
    readonly cellDirectory: string
    readonly port: number
    readonly uiOrigin: string
}

/** What the project's own install exports for a session: Vite, the plugin, and React's plugin. */
interface Boot {
    readonly createServer: typeof createServer
    readonly tx: typeof tx
    readonly react: typeof react
}

function isBoot(value: unknown): value is Boot {
    return (
        typeof value === 'object' &&
        value !== null &&
        'createServer' in value &&
        typeof value.createServer === 'function' &&
        'tx' in value &&
        typeof value.tx === 'function' &&
        'react' in value &&
        typeof value.react === 'function'
    )
}

/** The body of a successful response; any other status is an error naming the URL. */
async function fetchText(url: string): Promise<string> {
    const response = await fetch(url)
    if (!response.ok)
        throw new Error(`the dev server answered ${response.status} for ${url}`)
    return response.text()
}

export class SessionWorker {
    readonly #options: WorkerOptions
    readonly #send: (message: ServerMessage) => void
    readonly #startedAt = performance.now()
    #root = ''
    #observer: SessionObserver | null = null
    #boot: Boot | null = null
    #server: ViteDevServer | null = null

    constructor(
        options: WorkerOptions,
        send: (message: ServerMessage) => void
    ) {
        this.#options = options
        this.#send = send
    }

    /** Starts the dev server; the first build runs inside it. A failed first build leaves the server up. */
    async start(): Promise<void> {
        this.#root = await realpath(this.#options.root)
        this.#observer = new SessionObserver(
            new ObservedReader(new ProjectPaths(this.#root)),
            new GeneratedTree(this.#root),
            this.#send
        )
        const bootFile = path.join(this.#root, '.pg', 'boot.mjs')
        await mkdir(path.dirname(bootFile), { recursive: true })
        await writeFile(
            bootFile,
            [
                "export { createServer } from 'vite'",
                "export { default as tx } from '@tailwind-x/core/vite'",
                "export { default as react } from '@vitejs/plugin-react'",
                '',
            ].join('\n')
        )
        const loaded: unknown = await import(pathToFileURL(bootFile).href)
        if (!isBoot(loaded))
            throw new Error(
                `${bootFile} does not export createServer, tx and react`
            )
        this.#boot = loaded
        if (await this.#startServer(loaded, this.#observer))
            this.#announceReady()
    }

    async #startServer(
        boot: Boot,
        observer: SessionObserver
    ): Promise<boolean> {
        const preview = previewClientSource(this.#options.uiOrigin)
        const previewPlugin: Plugin = {
            name: 'tx-playground:preview',
            transformIndexHtml() {
                return [
                    {
                        tag: 'script',
                        attrs: { type: 'module' },
                        children: preview,
                        injectTo: 'head-prepend',
                    },
                ]
            },
        }
        const options: ObservedOptions = { [OBSERVER_KEY]: observer }
        this.#send({
            v: 1,
            type: 'session.progress',
            step: 'starting dev server',
        })
        try {
            const server = await boot.createServer({
                root: this.#root,
                configFile: false,
                cacheDir: path.join(this.#root, '.pg', 'vite'),
                logLevel: 'silent',
                clearScreen: false,
                appType: 'spa',
                plugins: [boot.tx(options), boot.react(), previewPlugin],
                server: {
                    host: '127.0.0.1',
                    port: this.#options.port,
                    strictPort: true,
                    fs: { allow: [this.#root, this.#options.cellDirectory] },
                },
            })
            await server.listen()
            this.#server = server
            return true
        } catch (error) {
            this.#send({
                v: 1,
                type: 'session.error',
                code: 'VITE',
                message: error instanceof Error ? error.message : String(error),
            })
            return false
        }
    }

    #announceReady(): void {
        this.#send({
            v: 1,
            type: 'session.ready',
            previewUrl: `http://127.0.0.1:${this.#options.port}/`,
            installed: readInstalled(this.#options.cellDirectory),
            readyMs:
                Math.round((performance.now() - this.#startedAt) * 10) / 10,
        })
    }

    async handle(request: WorkerRequest): Promise<void> {
        switch (request.type) {
            case 'files.patch':
                for (const change of request.changes)
                    await this.#write(
                        change.file,
                        'deleted' in change ? null : change.content
                    )
                // A session whose dev server did not start has no server yet;
                // the corrected files are its next attempt.
                if (
                    !this.#server &&
                    this.#boot &&
                    this.#observer &&
                    (await this.#startServer(this.#boot, this.#observer))
                )
                    this.#announceReady()
                return
            case 'css.get':
                await this.#css(request.entryId)
                return
            case 'module.get':
                await this.#module(request.file)
        }
    }

    async close(): Promise<void> {
        await this.#server?.close()
        this.#server = null
    }

    async #write(file: string, content: string | null): Promise<void> {
        if (!EDITABLE_FILE.test(file) || file.includes('..'))
            throw new Error(`${file} is not an editable project file`)
        const target = path.join(this.#root, ...file.split('/'))
        // Never write through a link anywhere below the session root.
        let directory = path.dirname(target)
        while (directory.startsWith(this.#root) && directory !== this.#root) {
            const stat = await lstat(directory).catch(() => null)
            if (stat?.isSymbolicLink())
                throw new Error(`${file} resolves through a link`)
            directory = path.dirname(directory)
        }
        const existing = await lstat(target).catch(() => null)
        if (existing?.isSymbolicLink()) throw new Error(`${file} is a link`)
        if (content === null) {
            await rm(target, { force: true })
            return
        }
        await mkdir(path.dirname(target), { recursive: true })
        await writeFile(target, content)
    }

    async #css(entryId: string): Promise<void> {
        const entry = this.#observer?.committed?.entries.find(
            (candidate) => candidate.entryId === entryId
        )
        if (!entry) throw new Error(`no committed entry ${entryId}`)
        const base = `http://127.0.0.1:${this.#options.port}/${entry.cssEntry}`
        this.#send({
            v: 1,
            type: 'css',
            entryId,
            committed: entry.css,
            // Exactly the bytes of the stylesheet request, and the CSS in the module a page imports.
            delivered: await fetchText(`${base}?direct`),
            served: deliveredCss(await fetchText(base)),
        })
    }

    async #module(file: string): Promise<void> {
        // Re-checked before the file system is touched, as `#write` does.
        if (!EDITABLE_FILE.test(file) || file.includes('..'))
            throw new Error(`${file} is not an editable project file`)
        let source = ''
        let readError: string | null = null
        try {
            source = await readFile(
                path.join(this.#root, ...file.split('/')),
                'utf8'
            )
        } catch (error) {
            // A module deleted between the click and the read is an answer, not a failure of the session.
            readError = error instanceof Error ? error.message : String(error)
        }
        const reply = (code: string | null, error: string | null) =>
            this.#send({ v: 1, type: 'module', file, source, code, error })
        if (readError !== null) {
            reply(null, readError)
            return
        }
        if (!this.#server) {
            reply(null, 'The dev server is not running.')
            return
        }
        try {
            const result = await this.#server.transformRequest(`/${file}`)
            reply(result?.code ?? null, null)
        } catch (error) {
            reply(null, error instanceof Error ? error.message : String(error))
        }
    }
}
