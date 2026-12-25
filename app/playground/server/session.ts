// One playground session: a fresh project directory that links a cell's
// installed node_modules, and the worker process that serves it. The broker
// relays messages; a session owns its directory and removes it on close.
import { type ChildProcess, fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
    copyFileSync,
    mkdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { freePort } from '../../../scripts/packed/shell.mjs'
import type { FileMap, ServerMessage } from '../shared/protocol.ts'
import { readServerMessage } from '../shared/protocol_read.ts'
import { Reader } from '../shared/reader.ts'
import type { Cell } from './cells.ts'
import { playgroundHome } from './paths.ts'
import { applicationEnv } from './process.ts'
import type { WorkerRequest } from './worker_protocol.ts'

const WORKER = fileURLToPath(new URL('./worker.ts', import.meta.url))

/** Writes `files` into `root` and links the cell's install, as an application has its own. */
export function writeProject(root: string, cell: Cell, files: FileMap): void {
    mkdirSync(root, { recursive: true })
    copyFileSync(
        path.join(cell.directory, 'package.json'),
        path.join(root, 'package.json')
    )
    // The session resolves every package from the cell, as an application
    // resolves from its own install; nothing is written into the cell.
    symlinkSync(
        path.join(cell.directory, 'node_modules'),
        path.join(root, 'node_modules'),
        'dir'
    )
    for (const [file, content] of Object.entries(files)) {
        const target = path.join(root, ...file.split('/'))
        mkdirSync(path.dirname(target), { recursive: true })
        writeFileSync(target, content)
    }
}

export interface OpenSessionOptions {
    readonly cell: Cell
    readonly files: FileMap
    /** The origin the preview posts console and HMR events to. */
    readonly uiOrigin: string
    readonly send: (message: ServerMessage) => void
    readonly home?: string
}

export class ProjectSession {
    readonly id: string
    readonly root: string
    readonly #child: ChildProcess
    #closed = false

    private constructor(id: string, root: string, child: ChildProcess) {
        this.id = id
        this.root = root
        this.#child = child
    }

    static async open(options: OpenSessionOptions): Promise<ProjectSession> {
        const id = randomBytes(6).toString('hex')
        const root = path.join(options.home ?? playgroundHome(), 'sessions', id)
        let child: ChildProcess
        try {
            writeProject(root, options.cell, options.files)
            const port = await freePort()
            child = fork(
                WORKER,
                [root, options.cell.directory, String(port), options.uiOrigin],
                {
                    cwd: root,
                    env: applicationEnv({ NODE_ENV: 'development' }),
                    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
                }
            )
        } catch (error) {
            // A session that never started leaves no directory behind.
            rmSync(root, { recursive: true, force: true })
            throw error
        }
        const session = new ProjectSession(id, root, child)
        // A worker's frames cross a process boundary: each is checked before it is relayed.
        child.on('message', (raw: unknown) => {
            try {
                options.send(readServerMessage(Reader.of(raw, 'worker')))
            } catch (error) {
                options.send({
                    v: 1,
                    type: 'session.error',
                    code: 'WORKER_PROTOCOL',
                    message:
                        error instanceof Error ? error.message : String(error),
                })
            }
        })
        child.on('exit', (code) => {
            if (!session.#closed)
                options.send({
                    v: 1,
                    type: 'session.error',
                    code: 'WORKER_EXIT',
                    message: `The session worker stopped (exit ${code ?? 'signal'}).`,
                })
        })
        return session
    }

    request(message: WorkerRequest): void {
        if (this.#child.connected) this.#child.send(message)
    }

    async close(): Promise<void> {
        if (this.#closed) return
        this.#closed = true
        await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
                this.#child.kill('SIGKILL')
                resolve()
            }, 5000)
            this.#child.once('exit', () => {
                clearTimeout(timer)
                resolve()
            })
            if (this.#child.connected) this.#child.send({ type: 'close' })
            else this.#child.kill('SIGTERM')
        })
        rmSync(this.root, { recursive: true, force: true })
    }
}
