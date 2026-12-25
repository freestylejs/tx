// Entry point of a session worker: one child process per playground session.
// The broker starts it with `fork`, so options arrive in argv and requests and
// messages travel over the IPC link. The worker lives exactly as long as that
// link, startup included.
import { pathToFileURL } from 'node:url'
import type { ServerMessage } from '../shared/protocol.ts'
import { readWorkerCommand } from './worker_protocol.ts'
import { SessionWorker, type WorkerOptions } from './worker_session.ts'

/** The options the broker passed in argv: root, cell directory, port and the UI's origin. */
function readOptions(argv: readonly string[]): WorkerOptions {
    const [root, cellDirectory, port, uiOrigin] = argv
    const number = Number(port)
    if (
        root === undefined ||
        cellDirectory === undefined ||
        uiOrigin === undefined ||
        !Number.isInteger(number)
    )
        throw new Error(
            'a session worker takes: <root> <cell directory> <port> <ui origin>'
        )
    return { root, cellDirectory, port: number, uiOrigin }
}

// After the broker disconnects the worker still closes its dev server, which
// emits observations; they have no one to reach. A message already in flight
// when the link closes fails with EPIPE: the callback takes that error instead
// of the process.
function send(message: ServerMessage): void {
    if (process.connected)
        process.send?.(message, undefined, undefined, () => undefined)
}

const entry = process.argv[1]
if (
    process.send &&
    entry !== undefined &&
    pathToFileURL(entry).href === import.meta.url
) {
    const report = (code: string, error: unknown) =>
        send({
            v: 1,
            type: 'session.error',
            code,
            message: error instanceof Error ? error.message : String(error),
        })
    const worker = new SessionWorker(readOptions(process.argv.slice(2)), send)
    // The first revision commits while `start` runs, and a broker can go away
    // during it. Requests wait for startup in order.
    const started = worker.start()
    let stopping = false
    const stop = () => {
        if (stopping) return
        stopping = true
        void started
            .then(() => worker.close())
            .catch(() => undefined)
            .finally(() => process.exit(0))
    }
    process.on('disconnect', stop)
    let queue: Promise<unknown> = started
    process.on('message', (raw: unknown) => {
        queue = queue
            .then(() => started)
            .then(() => {
                const command = readWorkerCommand(raw)
                if (command.type === 'close') {
                    stop()
                    return undefined
                }
                return worker.handle(command)
            })
            .catch((error: unknown) => report('REQUEST', error))
    })
    if (!process.connected) stop()
    // A failed startup still ends the worker with its error.
    await started
}
