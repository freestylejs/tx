// The host client's test doubles: a fake child process and spawner, a fake clock, and a host over them.
import {
    type Envelope,
    envelopeOf,
    HostReady,
    HostRequest,
    HostResponse,
    type ReadSet,
} from '@tailwind-x/model'
import { ChildTailwindHost } from '../host/child_host.ts'
import type { HostExitDetail } from '../host/errors.ts'
import type { HostClock, HostProcess, HostSpawner } from '../host/process.ts'
import type { ReadSetCheck } from '../host/read_set_check.ts'

export const READ_SET: ReadSet = { entries: [], digest: 'sha256:r' }

export class FakeProcess implements HostProcess {
    readonly pid: number
    readonly sent: HostRequest[] = []
    killed = false
    announced = false
    #message: ((message: unknown) => void) | null = null
    #exit: ((detail: HostExitDetail) => void) | null = null

    constructor(pid: number) {
        this.pid = pid
    }
    send(message: Envelope): void {
        // The client sends only request envelopes; the child validates them.
        const request = HostRequest.from(message)
        this.sent.push(request)
        // The client asks for the read set whenever a reply's digest is new to it: a child answers at once.
        if (request.kind === 'readSet')
            queueMicrotask(() =>
                this.respond({
                    id: request.id,
                    ok: true,
                    result: READ_SET,
                    readSetDigest: READ_SET.digest,
                    computeMs: 0,
                })
            )
    }
    onMessage(listener: (message: unknown) => void): void {
        this.#message = listener
    }
    onExit(listener: (detail: HostExitDetail) => void): void {
        this.#exit = listener
    }
    kill(): void {
        this.killed = true
    }
    emit(message: unknown): void {
        this.#message?.(message)
    }
    respond(response: HostResponse): void {
        this.emit(envelopeOf(HostResponse, response))
    }
    exit(detail: HostExitDetail): void {
        this.#exit?.(detail)
    }
    answer(result: unknown): void {
        const request = this.sent.at(-1)!
        this.respond({
            id: request.id,
            ok: true,
            result,
            readSetDigest: 'sha256:r',
            computeMs: 1,
        })
    }
}

export class FakeSpawner implements HostSpawner {
    readonly processes: FakeProcess[] = []
    spawn(): FakeProcess {
        const process = new FakeProcess(this.processes.length + 1)
        this.processes.push(process)
        return process
    }
    get last(): FakeProcess {
        return this.processes.at(-1)!
    }
}

export class FakeClock implements HostClock {
    time = 0
    readonly #timers: { at: number; callback: () => void; live: boolean }[] = []
    now(): number {
        return this.time
    }
    schedule(ms: number, callback: () => void): () => void {
        const timer = { at: this.time + ms, callback, live: true }
        this.#timers.push(timer)
        return () => {
            timer.live = false
        }
    }
    advance(ms: number): void {
        this.time += ms
        for (const timer of this.#timers)
            if (timer.live && timer.at <= this.time) {
                timer.live = false
                timer.callback()
            }
    }
}

/** The child's first message; a process that has sent it sends it never again. */
export const ready = (process: FakeProcess) => {
    if (process.announced) return
    process.announced = true
    process.emit(envelopeOf(HostReady, { node: 'v24' }))
}
export const flush = () => new Promise((resolve) => setImmediate(resolve))

export function setup(check?: ReadSetCheck) {
    const spawner = new FakeSpawner()
    const clock = new FakeClock()
    const host = new ChildTailwindHost({
        spawner,
        clock,
        deadlines: { loadState: 1000, build: 100 },
        ...(check === undefined ? {} : { readSetCheck: check }),
    })
    return { spawner, clock, host }
}
