/**
 * The resolver child and its client (architecture §6, §9). Module resolution runs in a killable child process with an
 * explicit environment, so a resolution blocked in a system call (a stalled network or FUSE mount) fails the command
 * with TX1810 within the deadline instead of hanging it, and `NODE_PATH` never takes part.
 *
 * The child is spawned once per session and answers batches. Every batch has a deadline and settles exactly once: with
 * the child's answers, or rejected with TX1810 when the child cannot start, fails, exits, cannot be sent to, misses the
 * deadline or the client closes. A missed deadline kills the child, presumed stalled, and rejects every batch pending
 * on it; a later batch spawns a fresh child. `close()` is idempotent and final.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { RESOLVER_CHILD_PROGRAM } from './child_program.ts'
import {
    childEnvironment,
    resolutionFlags,
    withoutWithheldFlags,
} from './node_flags.ts'
import {
    RESOLVER_PROTOCOL_FORMAT,
    type BatchMessage,
    type ChildMessage,
    type ChildSettings,
    type ResolveAnswer,
    type ResolveRequest,
} from './protocol.ts'
import { ResolverReplyDecoder } from './reply_decoder.ts'

/** The default deadline of a batch, and of the child's start. */
export const RESOLUTION_DEADLINE_MS = 30_000

/** TX1810: the resolver could not answer. It never means "not found"; a `not-found` answer does. */
export class ResolverUnavailableError extends Error {
    override readonly name = 'ResolverUnavailableError'
    readonly code = 'TX1810'
    readonly reason: string
    readonly requests: readonly ResolveRequest[]
    readonly suggestedResolution =
        'Rerun the command. If it fails again, check that the project files are readable and that the file system answers; a stalled network or FUSE mount stalls module resolution.'

    constructor(
        reason: string,
        requests: readonly ResolveRequest[],
        cause?: unknown
    ) {
        const first = requests[0]
        const subject = first
            ? ` (resolving "${first.specifier}" from ${first.from}${requests.length > 1 ? ` and ${requests.length - 1} more` : ''})`
            : ''
        super(
            `Module resolution unavailable: ${reason}${subject}`,
            cause === undefined ? undefined : { cause }
        )
        this.reason = reason
        this.requests = requests
    }
}

/** The resolution port the session depends on; tests inject their own. */
export interface ResolverClient {
    /** Answers in request order; rejects with {@link ResolverUnavailableError} only. */
    resolve(
        requests: readonly ResolveRequest[]
    ): Promise<readonly ResolveAnswer[]>
    close(): void
}

/** How a child is launched. */
export interface ResolverLaunch {
    readonly execPath: string
    readonly args: readonly string[]
    readonly env: Readonly<Record<string, string>>
    readonly cwd: string
}

/** The part of a child process the client drives. */
export interface ResolverProcess {
    /** Sends one batch; `failed` receives the error when it is not delivered. */
    send(message: BatchMessage, failed: (error: unknown) => void): void
    onMessage(listener: (message: ChildMessage) => void): void
    onError(listener: (error: unknown) => void): void
    /** The process ended; `detail` says how (`exited with code 9: …`). */
    onExit(listener: (detail: string) => void): void
    /** Kills the process (SIGKILL) without waiting for it. Idempotent. */
    stop(): void
}

export type ResolverProcessFactory = (launch: ResolverLaunch) => ResolverProcess

export interface ChildResolverClientOptions {
    readonly deadlineMs?: number
    /** The host's Node flags; the withheld ones are dropped. Default `process.execArgv`, read at each spawn. */
    readonly execArgv?: () => readonly string[]
    /** The environment the child's four variables are taken from. Default `process.env`. */
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly cwd?: string
    readonly execPath?: string
    /** Where oxc-resolver is loaded from: TX's own dependency, never the project's. */
    readonly oxcResolverPath?: string
    readonly startProcess?: ResolverProcessFactory
}

/** How much of the child's stderr a failure quotes. */
const STDERR_TAIL = 2_000

/**
 * A Node child that speaks newline-delimited JSON over its own stdin and stdout pipes. It is released from the start
 * (the process and its three pipes unref'd), so an idle child holds no command open; its stderr is a private pipe quoted
 * when the child ends, and it never holds the host's stdout or stderr open.
 */
class NodeResolverProcess implements ResolverProcess {
    readonly #child: ChildProcess
    readonly #messageListeners: Array<(message: ChildMessage) => void> = []
    #stdout = ''
    #stderr = ''
    #stopped = false

    constructor(launch: ResolverLaunch) {
        this.#child = spawn(launch.execPath, [...launch.args], {
            cwd: launch.cwd,
            env: { ...launch.env },
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
        })
        this.#child.stdout?.setEncoding('utf8')
        this.#child.stdout?.on('data', (chunk: string) => this.#read(chunk))
        this.#child.stderr?.setEncoding('utf8')
        this.#child.stderr?.on('data', (chunk: string) => {
            this.#stderr = (this.#stderr + chunk).slice(-STDERR_TAIL)
        })
        // Errors of the pipes surface as the child's exit; they never throw into the host.
        this.#child.stdin?.on('error', () => undefined)
        this.#child.unref()
        for (const stream of [
            this.#child.stdin,
            this.#child.stdout,
            this.#child.stderr,
        ]) {
            ;(stream as unknown as { unref?: () => void } | null)?.unref?.()
        }
    }

    send(message: BatchMessage, failed: (error: unknown) => void): void {
        const stdin = this.#child.stdin
        if (!stdin || stdin.destroyed)
            return failed(new Error('the resolver child has no input pipe'))
        try {
            stdin.write(`${JSON.stringify(message)}\n`, (error) => {
                if (error) failed(error)
            })
        } catch (error) {
            failed(error)
        }
    }

    onMessage(listener: (message: ChildMessage) => void): void {
        this.#messageListeners.push(listener)
    }

    onError(listener: (error: unknown) => void): void {
        this.#child.on('error', listener)
    }

    onExit(listener: (detail: string) => void): void {
        // `close` follows the exit once stdout and stderr are read to their end.
        this.#child.on('close', (code, signal) => {
            const how =
                code === null
                    ? `was ended by ${signal}`
                    : `exited with code ${code}`
            const stderr = this.#stderr.trim()
            listener(stderr === '' ? how : `${how}: ${stderr}`)
        })
    }

    stop(): void {
        if (this.#stopped) return
        this.#stopped = true
        this.#child.kill('SIGKILL')
        this.#child.stdin?.destroy()
        this.#child.stdout?.destroy()
        this.#child.stderr?.destroy()
    }

    /** One JSON message per line of the child's stdout. */
    #read(chunk: string): void {
        this.#stdout += chunk
        let newline = this.#stdout.indexOf('\n')
        while (newline !== -1) {
            const line = this.#stdout.slice(0, newline)
            this.#stdout = this.#stdout.slice(newline + 1)
            if (line.trim() !== '') {
                let message: ChildMessage | undefined
                try {
                    message = JSON.parse(line) as ChildMessage
                } catch {
                    message = undefined
                }
                if (message)
                    for (const listener of this.#messageListeners)
                        listener(message)
            }
            newline = this.#stdout.indexOf('\n')
        }
    }
}

interface Running {
    readonly process: ResolverProcess
    ready: boolean
    readonly readyWaiters: Array<() => void>
}

interface Pending {
    readonly owner: Running
    readonly requests: readonly ResolveRequest[]
    readonly resolve: (answers: readonly ResolveAnswer[]) => void
    readonly reject: (error: ResolverUnavailableError) => void
    readonly timer: ReturnType<typeof setTimeout>
    sent: boolean
}

export class ChildResolverClient implements ResolverClient {
    readonly #deadlineMs: number
    readonly #options: ChildResolverClientOptions
    readonly #pending = new Map<number, Pending>()
    readonly #decoder = new ResolverReplyDecoder()
    #child: Running | undefined
    #closed = false
    #sequence = 0
    #spawns = 0

    constructor(options: ChildResolverClientOptions = {}) {
        this.#options = options
        this.#deadlineMs = options.deadlineMs ?? RESOLUTION_DEADLINE_MS
    }

    /** How many children this client has spawned. */
    get spawnCount(): number {
        return this.#spawns
    }

    /** Spawns the child now (architecture §6: at session start) and settles when it is ready to answer. */
    start(): Promise<void> {
        return this.#batch([]).then(() => undefined)
    }

    resolve(
        requests: readonly ResolveRequest[]
    ): Promise<readonly ResolveAnswer[]> {
        return this.#batch(requests)
    }

    close(): void {
        if (this.#closed) return
        this.#closed = true
        const owner = this.#child
        this.#child = undefined
        for (const id of this.#pending.keys()) {
            this.#settle(id, (entry) =>
                entry.reject(
                    new ResolverUnavailableError(
                        'the resolver closed',
                        entry.requests
                    )
                )
            )
        }
        owner?.process.stop()
    }

    /** One batch; an empty batch only waits for the child to be ready. */
    #batch(
        requests: readonly ResolveRequest[]
    ): Promise<readonly ResolveAnswer[]> {
        if (this.#closed)
            return Promise.reject(
                new ResolverUnavailableError('the resolver is closed', requests)
            )
        let owner: Running
        try {
            owner = this.#child ?? (this.#child = this.#spawn())
        } catch (error) {
            return Promise.reject(
                new ResolverUnavailableError(
                    'the resolver child could not start',
                    requests,
                    error
                )
            )
        }
        const id = ++this.#sequence
        return new Promise((resolve, reject) => {
            // The child is unref'd, so an idle client holds no command open; this timer stays ref'd so that a batch
            // owed an answer keeps the command alive until its deadline, and then fails it with TX1810.
            const timer = setTimeout(() => this.#missed(id), this.#deadlineMs)
            this.#pending.set(id, {
                owner,
                requests,
                resolve,
                reject,
                timer,
                sent: false,
            })
            if (owner.ready) this.#send(id)
            else owner.readyWaiters.push(() => this.#send(id))
        })
    }

    #spawn(): Running {
        const options = this.#options
        const execArgv = options.execArgv?.() ?? process.execArgv
        const { conditions, preserveSymlinks } = resolutionFlags(execArgv)
        const settings: ChildSettings = {
            format: RESOLVER_PROTOCOL_FORMAT,
            conditions,
            preserveSymlinks,
        }
        const oxcResolverPath =
            options.oxcResolverPath ??
            createRequire(import.meta.url).resolve('oxc-resolver')
        const launch: ResolverLaunch = {
            execPath: options.execPath ?? process.execPath,
            args: [
                ...withoutWithheldFlags(execArgv),
                '--eval',
                RESOLVER_CHILD_PROGRAM,
                '--',
                oxcResolverPath,
                JSON.stringify(settings),
            ],
            env: childEnvironment(options.env ?? process.env),
            cwd: options.cwd ?? process.cwd(),
        }
        const spawned = (
            options.startProcess ?? ((value) => new NodeResolverProcess(value))
        )(launch)
        this.#spawns += 1
        const running: Running = {
            process: spawned,
            ready: false,
            readyWaiters: [],
        }
        spawned.onMessage((message) => this.#onMessage(running, message))
        spawned.onError((error) =>
            this.#stop(running, 'the resolver child failed', error)
        )
        spawned.onExit((detail) => {
            if (this.#child === running) this.#child = undefined
            this.#failOwned(running, `the resolver child ${detail}`)
        })
        return running
    }

    #onMessage(owner: Running, message: ChildMessage): void {
        if (message.format !== RESOLVER_PROTOCOL_FORMAT) {
            return this.#stop(
                owner,
                `the resolver child answered format ${String(message.format)}`
            )
        }
        if (message.type === 'ready') {
            owner.ready = true
            for (const send of owner.readyWaiters.splice(0)) send()
            return
        }
        const entry = this.#pending.get(message.id)
        if (!entry || entry.owner !== owner) return
        const answers = this.#decoder.decode(message, entry.requests.length)
        if (typeof answers === 'string') return this.#stop(owner, answers)
        this.#settle(message.id, (settled) => settled.resolve(answers))
    }

    #send(id: number): void {
        const entry = this.#pending.get(id)
        if (!entry || entry.sent) return
        entry.sent = true
        if (entry.requests.length === 0)
            return this.#settle(id, (settled) => settled.resolve([]))
        const message: BatchMessage = {
            format: RESOLVER_PROTOCOL_FORMAT,
            id,
            requests: entry.requests,
        }
        entry.owner.process.send(message, (error) =>
            this.#settle(id, (settled) =>
                settled.reject(
                    new ResolverUnavailableError(
                        'the batch could not be sent',
                        settled.requests,
                        error
                    )
                )
            )
        )
    }

    /** A missed deadline: the child is presumed stalled and killed. */
    #missed(id: number): void {
        const entry = this.#pending.get(id)
        if (!entry) return
        const reason = `no answer within ${this.#deadlineMs} ms`
        this.#settle(id, () =>
            entry.reject(new ResolverUnavailableError(reason, entry.requests))
        )
        this.#stop(
            entry.owner,
            `the resolver child was killed after a batch got no answer within ${this.#deadlineMs} ms`
        )
    }

    #stop(owner: Running, reason: string, cause?: unknown): void {
        if (this.#child === owner) this.#child = undefined
        this.#failOwned(owner, reason, cause)
        owner.process.stop()
    }

    /** Rejects the batches sent to `owner`, never those of its successor. */
    #failOwned(owner: Running, reason: string, cause?: unknown): void {
        for (const [id, entry] of this.#pending) {
            if (entry.owner !== owner) continue
            this.#settle(id, () =>
                entry.reject(
                    new ResolverUnavailableError(reason, entry.requests, cause)
                )
            )
        }
    }

    #settle(id: number, outcome: (entry: Pending) => void): void {
        const entry = this.#pending.get(id)
        if (!entry) return
        this.#pending.delete(id)
        clearTimeout(entry.timer)
        outcome(entry)
    }
}
