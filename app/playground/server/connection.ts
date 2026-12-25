// One browser tab's WebSocket: it owns at most one session at a time, turns
// the tab's messages into session work and relays the session's messages back.
import type { WebSocket } from 'ws'
import {
    type ClientMessage,
    type FileChange,
    type FileMap,
    type ServerMessage,
    validateFiles,
} from '../shared/protocol.ts'
import { readClientMessage } from '../shared/protocol_read.ts'
import { Reader } from '../shared/reader.ts'
import type { Cell, CellStore } from './cells.ts'
import type { Engine } from './engine.ts'
import type { ReleaseCatalogue } from './releases.ts'
import { ProjectSession } from './session.ts'

export interface ConnectionContext {
    readonly engine: Engine
    readonly catalogue: ReleaseCatalogue
    readonly cells: CellStore
    /** Remembers an installed cell for the editor-types endpoint. */
    readonly remember: (cell: Cell) => void
    readonly log: (line: string) => void
}

export class ClientConnection {
    readonly #socket: WebSocket
    readonly #uiOrigin: string
    readonly #context: ConnectionContext
    #session: ProjectSession | null = null
    #files: FileMap = {}
    /** Messages are handled in order: opening a session takes minutes on a cold cell. */
    #queue: Promise<void> = Promise.resolve()

    constructor(
        socket: WebSocket,
        uiOrigin: string,
        context: ConnectionContext
    ) {
        this.#socket = socket
        this.#uiOrigin = uiOrigin
        this.#context = context
        socket.on('message', (data) => this.#onMessage(String(data)))
        socket.on('close', () => this.#enqueue(() => this.#closeSession()))
        this.#send({
            v: 1,
            type: 'hello',
            engine: context.engine.info,
            releases: context.catalogue.releases,
            releaseSource: context.catalogue.source,
            defaultTailwind: context.catalogue.defaultTailwind,
        })
    }

    #send(message: ServerMessage): void {
        if (this.#socket.readyState === this.#socket.OPEN)
            this.#socket.send(JSON.stringify(message))
    }

    #fail(code: string, message: string): void {
        this.#send({ v: 1, type: 'session.error', code, message })
    }

    #enqueue(work: () => Promise<void>): void {
        this.#queue = this.#queue
            .then(work)
            .catch((error: unknown) =>
                this.#fail(
                    'OPEN',
                    error instanceof Error ? error.message : String(error)
                )
            )
    }

    async #closeSession(): Promise<void> {
        await this.#session?.close()
        this.#session = null
    }

    #onMessage(data: string): void {
        let message: ClientMessage
        try {
            message = readClientMessage(Reader.json(data, 'message'))
        } catch (error) {
            this.#fail(
                'PROTOCOL',
                error instanceof Error ? error.message : String(error)
            )
            return
        }
        switch (message.type) {
            case 'session.open':
                this.#enqueue(() => this.#open(message.tailwind, message.files))
                return
            case 'files.patch':
                this.#enqueue(async () => this.#patch(message.changes))
                return
            case 'css.get':
            case 'module.get':
                this.#enqueue(async () => this.#session?.request(message))
                return
            case 'session.close':
                this.#enqueue(() => this.#closeSession())
        }
    }

    async #open(tailwind: string, files: FileMap): Promise<void> {
        await this.#closeSession()
        if (!this.#context.catalogue.has(tailwind)) {
            this.#fail(
                'VERSION',
                `tailwindcss ${tailwind} is not a listed release.`
            )
            return
        }
        const invalid = validateFiles(files)
        if (invalid) {
            this.#fail('FILES', invalid)
            return
        }
        this.#files = files
        this.#send({
            v: 1,
            type: 'session.progress',
            step: 'preparing environment',
            detail: `tailwindcss ${tailwind}`,
        })
        const cell = await this.#context.cells.ensure(
            this.#context.engine,
            tailwind,
            (line) => this.#send({ v: 1, type: 'session.progress', step: line })
        )
        this.#context.remember(cell)
        if (this.#socket.readyState !== this.#socket.OPEN) return
        this.#send({ v: 1, type: 'session.progress', step: 'creating project' })
        this.#session = await ProjectSession.open({
            cell,
            files,
            uiOrigin: this.#uiOrigin,
            send: (message) => this.#send(message),
        })
        this.#context.log(`session ${this.#session.id} tailwindcss ${tailwind}`)
    }

    #patch(changes: readonly FileChange[]): void {
        if (!this.#session) return
        const next: Record<string, string> = { ...this.#files }
        for (const change of changes) {
            if ('deleted' in change) delete next[change.file]
            else next[change.file] = change.content
        }
        const invalid = validateFiles(next)
        if (invalid) {
            this.#fail('FILES', invalid)
            return
        }
        this.#files = next
        this.#session.request({ type: 'files.patch', changes })
    }
}
