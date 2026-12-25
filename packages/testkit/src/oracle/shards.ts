/**
 * Runs the oracle's questions in child processes under a heap cap and a deadline. A child that dies, runs out of time or
 * answers something else is an error: a missing shard is never an empty one.
 */
import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
    isReply,
    type OracleAnswers,
    type OracleRequest,
    type OracleTask,
} from './protocol.ts'

const CHILD = fileURLToPath(new URL('./child.ts', import.meta.url))

export interface ShardLimits {
    readonly heapMegabytes: number
    readonly timeoutMs: number
}

export const SHARD_LIMITS: ShardLimits = {
    heapMegabytes: 1536,
    timeoutMs: 300_000,
}

/** A shard that gave no answer. */
export class OracleShardError extends Error {}

/** Asks one child one task. */
export function askShard<K extends OracleTask['kind']>(
    request: OracleRequest & { readonly task: { readonly kind: K } },
    limits: ShardLimits = SHARD_LIMITS
): Promise<OracleAnswers[K]> {
    const { kind } = request.task
    return new Promise((resolve, reject) => {
        const child = fork(CHILD, [], {
            execArgv: [
                `--max-old-space-size=${limits.heapMegabytes}`,
                '--disable-warning=ExperimentalWarning',
            ],
            stdio: ['ignore', 'inherit', 'pipe', 'ipc'],
        })
        let stderr = ''
        const fail = (reason: string) => {
            clearTimeout(deadline)
            child.kill('SIGKILL')
            reject(
                new OracleShardError(
                    `oracle shard ${kind} on ${request.tailwind}: ${reason}${stderr === '' ? '' : `\n${stderr.slice(-2000)}`}`
                )
            )
        }
        const deadline = setTimeout(
            () => fail(`no answer in ${limits.timeoutMs} ms`),
            limits.timeoutMs
        )
        child.stderr?.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8')
        })
        child.once('error', (error) => fail(error.message))
        child.once('exit', (code, signal) =>
            fail(`exited before its answer (${signal ?? code})`)
        )
        child.once('message', (message: unknown) => {
            if (!isReply(kind, message)) return fail('not an oracle reply')
            if (!message.ok) return fail(message.error)
            clearTimeout(deadline)
            child.removeAllListeners('exit')
            child.disconnect()
            resolve(message.answer)
        })
        child.send(request)
    })
}

/** Runs `jobs` at most `width` at a time, results in order; one failure fails all. */
export async function inParallel<T>(
    jobs: readonly (() => Promise<T>)[],
    width: number
): Promise<T[]> {
    const results: T[] = []
    let next = 0
    const worker = async () => {
        while (next < jobs.length) {
            const at = next++
            const job = jobs[at]
            if (job !== undefined) results[at] = await job()
        }
    }
    await Promise.all(Array.from({ length: width }, worker))
    return results
}
