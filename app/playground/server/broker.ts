// The playground server: serves the UI, the editor type bundle and one
// WebSocket per browser tab. It listens on the loopback interface only,
// requires the launch token, and checks Host and Origin so another site in
// the same browser cannot drive it (DNS rebinding, cross-site WebSocket).
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import {
    createServer,
    type IncomingMessage,
    type Server,
    type ServerResponse,
} from 'node:http'
import path from 'node:path'
import { WebSocketServer } from 'ws'
import type { Cell, CellStore } from './cells.ts'
import { ClientConnection } from './connection.ts'
import type { Engine } from './engine.ts'
import type { ReleaseCatalogue } from './releases.ts'
import { EditorTypes } from './types.ts'

export interface BrokerOptions {
    readonly port: number
    readonly engine: Engine
    readonly catalogue: ReleaseCatalogue
    readonly cells: CellStore
    readonly uiDirectory: string
    readonly token?: string
    readonly log: (line: string) => void
}

export interface Broker {
    readonly url: string
    readonly token: string
    close(): Promise<void>
}

const MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.map': 'application/json',
}

class BrokerServer implements Broker {
    readonly token: string
    readonly #options: BrokerOptions
    readonly #cells = new Map<string, Cell>()
    readonly #types = new EditorTypes()
    readonly #http: Server
    readonly #sockets = new WebSocketServer({
        noServer: true,
        maxPayload: 1 << 20,
    })
    /** The open tabs; the connections live as long as their sockets. */
    readonly #connections = new Set<ClientConnection>()
    #port = 0

    constructor(options: BrokerOptions) {
        this.#options = options
        this.token = options.token ?? randomBytes(18).toString('base64url')
        // No exception may escape a listener: it would end the server process.
        this.#http = createServer((request, response) => {
            try {
                this.#handle(request, response)
            } catch {
                if (!response.headersSent) response.writeHead(500)
                response.end()
            }
        })
        this.#http.on('upgrade', (request, socket, head) => {
            const origin = request.headers.origin ?? ''
            let url: URL | null = null
            try {
                // The Host is checked before anything is built from it.
                if (this.#allowedHost(request.headers.host))
                    url = new URL(
                        request.url ?? '/',
                        `http://${request.headers.host}`
                    )
            } catch {
                url = null
            }
            if (
                url === null ||
                url.pathname !== '/ws' ||
                url.searchParams.get('token') !== this.token ||
                !this.#allowedOrigin(origin)
            ) {
                socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
                socket.destroy()
                return
            }
            this.#sockets.handleUpgrade(request, socket, head, (ws) => {
                const connection = new ClientConnection(ws, origin, {
                    engine: options.engine,
                    catalogue: options.catalogue,
                    cells: options.cells,
                    remember: (cell) => this.#cells.set(cell.tailwind, cell),
                    log: options.log,
                })
                this.#connections.add(connection)
                ws.on('close', () => this.#connections.delete(connection))
            })
        })
    }

    get url(): string {
        return `http://127.0.0.1:${this.#port}/?token=${this.token}`
    }

    async listen(): Promise<void> {
        await new Promise<void>((resolve) =>
            this.#http.listen(this.#options.port, '127.0.0.1', resolve)
        )
        const address = this.#http.address()
        if (address === null || typeof address === 'string')
            throw new Error('the playground server has no TCP address')
        this.#port = address.port
        this.#options.log(`listening on http://127.0.0.1:${this.#port}`)
    }

    async close(): Promise<void> {
        for (const client of this.#sockets.clients) client.close()
        await new Promise<void>((resolve) => this.#http.close(() => resolve()))
    }

    #allowedHost(host: string | undefined): boolean {
        return (
            host === `127.0.0.1:${this.#port}` ||
            host === `localhost:${this.#port}`
        )
    }

    #allowedOrigin(origin: string): boolean {
        return (
            origin === `http://127.0.0.1:${this.#port}` ||
            origin === `http://localhost:${this.#port}`
        )
    }

    #handle(request: IncomingMessage, response: ServerResponse): void {
        if (!this.#allowedHost(request.headers.host)) {
            response.writeHead(421).end()
            return
        }
        let url: URL
        try {
            url = new URL(request.url ?? '/', `http://${request.headers.host}`)
        } catch {
            response.writeHead(400).end()
            return
        }
        if (url.pathname === '/api/types') {
            this.#serveTypes(url, response)
            return
        }
        this.#serveFile(url, response)
    }

    #serveTypes(url: URL, response: ServerResponse): void {
        if (url.searchParams.get('token') !== this.token) {
            response.writeHead(401).end()
            return
        }
        const cell = this.#cells.get(url.searchParams.get('tailwind') ?? '')
        if (!cell) {
            response.writeHead(404).end()
            return
        }
        response.writeHead(200, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
        })
        response.end(JSON.stringify(this.#types.of(cell.directory)))
    }

    #serveFile(url: URL, response: ServerResponse): void {
        const { uiDirectory } = this.#options
        let requested: string
        try {
            requested =
                url.pathname === '/'
                    ? 'index.html'
                    : decodeURIComponent(url.pathname.slice(1))
        } catch {
            response.writeHead(400).end()
            return
        }
        const file = path.resolve(uiDirectory, requested)
        const inside =
            file.startsWith(`${uiDirectory}${path.sep}`) &&
            existsSync(file) &&
            statSync(file).isFile()
        const target = inside ? file : path.join(uiDirectory, 'index.html')
        if (!existsSync(target)) {
            response.writeHead(503, { 'content-type': 'text/plain' })
            response.end(
                'The playground UI is not built. Run `pnpm playground`.'
            )
            return
        }
        response.writeHead(200, {
            'content-type':
                MIME[path.extname(target)] ?? 'application/octet-stream',
            'cache-control':
                inside && requested.startsWith('assets/')
                    ? 'public, max-age=31536000, immutable'
                    : 'no-cache',
            'x-content-type-options': 'nosniff',
            'referrer-policy': 'no-referrer',
        })
        response.end(readFileSync(target))
    }
}

export async function startBroker(options: BrokerOptions): Promise<Broker> {
    const broker = new BrokerServer(options)
    await broker.listen()
    return broker
}
