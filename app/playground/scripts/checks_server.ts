// S: the server's boundary. No request, upgrade or client message can make the
// broker read outside a project, crash it, or name a file a project may not
// hold.
import assert from 'node:assert/strict'
import { request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type Broker, startBroker } from '../server/broker.ts'
import { type Cell, CellStore } from '../server/cells.ts'
import type { Engine } from '../server/engine.ts'
import { cellPins, ReleaseCatalogue } from '../server/releases.ts'
import { readWorkerCommand } from '../server/worker_protocol.ts'
import { readClientMessage } from '../shared/protocol_read.ts'
import { Reader, ReadError } from '../shared/reader.ts'
import { templateById } from '../shared/templates/index.ts'
import { type CheckRunner, LiveSession } from './harness.ts'

export interface ServerChecksContext {
    readonly runner: CheckRunner
    readonly cell: Cell
}

/** Paths a project cannot hold: outside the root, or not an editable file. */
const FORBIDDEN_PATHS = [
    '../x',
    'src/../../x.ts',
    '../../../etc/passwd',
    'node_modules/x',
    '/etc/passwd',
    '.tx/env.d.ts',
    'package.json',
]

export class ServerChecks {
    readonly #context: ServerChecksContext

    constructor(context: ServerChecksContext) {
        this.#context = context
    }

    async run(): Promise<void> {
        const { runner } = this.#context
        if (!runner.wants('S')) return
        await runner.check('S the broker survives a malformed request', () =>
            this.#withBroker((broker) => this.#malformedRequest(broker))
        )
        await runner.check('S an upgrade with a bad Host is refused', () =>
            this.#withBroker((broker) => this.#badUpgrade(broker))
        )
        await runner.check(
            'S a client message names only editable project files',
            async () => this.#forbiddenPaths()
        )
        await runner.check(
            'S a module that does not exist answers with an error',
            () => this.#missingModule()
        )
    }

    async #withBroker(work: (broker: Broker) => Promise<void>): Promise<void> {
        const directory = mkdtempSync(
            path.join(os.tmpdir(), 'tx-playground-ui-')
        )
        writeFileSync(path.join(directory, 'index.html'), '<!doctype html>')
        const engine: Engine = {
            info: { key: 'stub', commit: 'stub', dirty: false, version: '0' },
            tarballs: {},
        }
        const broker = await startBroker({
            port: 0,
            engine,
            catalogue: new ReleaseCatalogue(
                ['4.0.0'],
                ['4.0.0'],
                'tested-only'
            ),
            cells: new CellStore(cellPins()),
            uiDirectory: directory,
            log: () => undefined,
        })
        try {
            await work(broker)
        } finally {
            await broker.close()
            rmSync(directory, { recursive: true, force: true })
        }
    }

    /** One request with the path exactly as given (a URL parser would normalize it). */
    #get(broker: Broker, requestPath: string): Promise<number> {
        const { port } = new URL(broker.url)
        return new Promise((resolve, reject) => {
            const sent = httpRequest(
                {
                    host: '127.0.0.1',
                    port: Number(port),
                    path: requestPath,
                    headers: { host: `127.0.0.1:${port}` },
                },
                (response) => {
                    response.resume()
                    resolve(response.statusCode ?? 0)
                }
            )
            sent.on('error', reject)
            sent.end()
        })
    }

    async #malformedRequest(broker: Broker): Promise<void> {
        assert.equal(await this.#get(broker, '/%E0'), 400, 'GET /%E0')
        assert.equal(await this.#get(broker, '/%'), 400, 'GET /%')
        assert.equal(
            await this.#get(broker, '/api/types?tailwind=%E0&token=x'),
            401,
            'a bad query without the token'
        )
        // The server is still up: a second request is answered.
        assert.equal(await this.#get(broker, '/'), 200, 'GET / afterwards')
    }

    /** The raw status line of an upgrade request with the given Host and target. */
    #upgrade(broker: Broker, host: string, target: string): Promise<string> {
        const { port } = new URL(broker.url)
        return new Promise((resolve, reject) => {
            const socket = connect(Number(port), '127.0.0.1')
            let text = ''
            socket.on('data', (chunk) => {
                text += chunk.toString()
                if (text.includes('\r\n')) socket.destroy()
            })
            socket.on('close', () => resolve(text.split('\r\n')[0] ?? ''))
            socket.on('error', reject)
            socket.write(
                `GET ${target} HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: http://${host}\r\n\r\n`
            )
        })
    }

    async #badUpgrade(broker: Broker): Promise<void> {
        const token = new URL(broker.url).searchParams.get('token')
        for (const host of ['evil.example', '[', '127.0.0.1:1', ''])
            assert.match(
                await this.#upgrade(broker, host, `/ws?token=${token}`),
                /^HTTP\/1\.1 403/u,
                `an upgrade with Host "${host}"`
            )
        // A malformed target with the right Host is refused too, and the server lives on.
        const { host } = new URL(broker.url)
        assert.match(
            await this.#upgrade(broker, host, '//[/ws'),
            /^HTTP\/1\.1 (?:403|400)/u
        )
        assert.equal(await this.#get(broker, '/'), 200, 'GET / afterwards')
    }

    #forbiddenPaths(): void {
        for (const file of FORBIDDEN_PATHS) {
            for (const frame of [
                { v: 1, type: 'module.get', file },
                {
                    v: 1,
                    type: 'files.patch',
                    changes: [{ file, content: 'x' }],
                },
                {
                    v: 1,
                    type: 'files.patch',
                    changes: [{ file, deleted: true }],
                },
            ])
                assert.throws(
                    () => readClientMessage(Reader.of(frame, 'frame')),
                    ReadError,
                    `${frame.type} ${file}`
                )
            assert.throws(
                () => readWorkerCommand({ type: 'module.get', file }),
                ReadError,
                `worker module.get ${file}`
            )
        }
        // An editable path is read.
        assert.deepEqual(
            readClientMessage(
                Reader.of(
                    { v: 1, type: 'module.get', file: 'src/App.tsx' },
                    'frame'
                )
            ),
            { v: 1, type: 'module.get', file: 'src/App.tsx' }
        )
    }

    async #missingModule(): Promise<void> {
        const live = await LiveSession.open(
            this.#context.cell,
            templateById('hello').files
        )
        try {
            await live.nextRevision(0, 'committed')
            await live.ready()
            const answer = await live.module('src/missing.ts')
            assert.ok(answer.error, 'no error for a module that does not exist')
            assert.equal(answer.code, null)
            assert.equal(
                live.of('session.error').length,
                0,
                'the missing module became a session error'
            )
        } finally {
            await live.close()
        }
    }
}
