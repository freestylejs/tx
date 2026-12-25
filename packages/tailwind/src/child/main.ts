import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    envelopeOf,
    type HostFailure,
    HostReady,
    HostRequest,
    HostResponse,
} from '@tailwind-x/model'
import { ReadRecorder } from './recorder.ts'
import { HostService } from './service.ts'
import { HostFailureError } from './state.ts'

const ownDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const recorder = new ReadRecorder(ownDir)
recorder.install()
const service = new HostService(recorder)

function failureOf(error: unknown): HostFailure {
    if (error instanceof HostFailureError)
        return {
            reason: error.reason,
            message: error.message,
            ...(error.place === null ? {} : { place: error.place }),
            ...(error.recoveryFiles.length === 0
                ? {}
                : { recoveryFiles: error.recoveryFiles }),
        }
    return {
        reason: 'internal',
        message:
            error instanceof Error
                ? (error.stack ?? error.message)
                : String(error),
    }
}

/** The id of a message the protocol rejects, when it has one the session can match. */
function idOf(message: unknown): number {
    const value = (message as { value?: { id?: unknown } } | null)?.value?.id
    return typeof value === 'number' && Number.isInteger(value) ? value : 0
}

let queue: Promise<void> = Promise.resolve()

process.on('message', (message: unknown) => {
    queue = queue.then(async () => {
        const started = performance.now()
        let response: HostResponse
        let dispose = false
        try {
            const request = HostRequest.from(message)
            dispose = request.kind === 'dispose'
            try {
                const result = await service.answer(request)
                response = {
                    id: request.id,
                    ok: true,
                    result,
                    readSetDigest: service.readSet().digest,
                    computeMs: performance.now() - started,
                }
            } catch (error) {
                response = {
                    id: request.id,
                    ok: false,
                    failure: failureOf(error),
                    readSetDigest: service.readSet().digest,
                    computeMs: performance.now() - started,
                }
            }
        } catch (error) {
            response = {
                id: idOf(message),
                ok: false,
                failure: {
                    reason: 'invalid-request',
                    message:
                        error instanceof Error ? error.message : String(error),
                },
                readSetDigest: service.readSet().digest,
                computeMs: performance.now() - started,
            }
        }
        process.send?.(
            envelopeOf(HostResponse, response),
            undefined,
            undefined,
            () => {
                if (dispose) process.exit(0)
            }
        )
    })
})
// The session is gone: nothing can read an answer any more.
process.on('disconnect', () => process.exit(0))

recorder.start()
process.send?.(envelopeOf(HostReady, { node: process.version }))
