// The session observer: what the Vite plugin reports about each mutation of
// its build session, relayed to the UI as protocol messages. The plugin
// isolates every call (what is thrown here is discarded) and never reads a
// result, so this class only watches; it changes no build. An event that is
// not what the seam documents is reported to the UI as a session error.
import type {
    ProjectInfo,
    RevisionInfo,
    ServerMessage,
    StageInfo,
} from '../shared/protocol.ts'
import { ReadError } from '../shared/reader.ts'
import type { GeneratedTree } from './generated_tree.ts'
import type { Observer } from './observer_types.ts'
import {
    type EndView,
    type ObservedReader,
    projectOf,
    type RevisionView,
    type StartView,
} from './revision_view.ts'

interface RunningMutation extends StartView {
    /** The stages that closed while it ran: its own record when the build threw before a revision existed. */
    readonly live: StageInfo[]
}

export class SessionObserver implements Observer {
    readonly #reader: ObservedReader
    readonly #tree: GeneratedTree
    readonly #send: (message: ServerMessage) => void
    #running: RunningMutation | null = null
    #project: ProjectInfo | null = null
    #committed: RevisionView | null = null

    constructor(
        reader: ObservedReader,
        tree: GeneratedTree,
        send: (message: ServerMessage) => void
    ) {
        this.#reader = reader
        this.#tree = tree
        this.#send = send
    }

    /** The committed revision the engine last reported (`null` before the first commit). */
    get committed(): RevisionView | null {
        return this.#committed
    }

    start(event: unknown): void {
        this.#guard(() => {
            const start = this.#reader.start(event)
            this.#running = { ...start, live: [] }
            this.#send({
                v: 1,
                type: 'revision.start',
                n: start.n,
                phase: start.phase,
                files: start.files,
            })
        })
    }

    stage(event: unknown): void {
        this.#guard(() => {
            const stage = this.#reader.stage(event)
            this.#running?.live.push(stage)
            this.#send({
                v: 1,
                type: 'revision.stage',
                n: this.#running?.n ?? null,
                stage,
            })
        })
    }

    end(event: unknown): void {
        this.#guard(() => {
            const end = this.#reader.end(event)
            const running =
                this.#running?.n === end.n
                    ? this.#running
                    : { n: end.n, phase: 'apply' as const, files: [], live: [] }
            this.#running = null
            const revision = this.#apply(end, running)
            this.#send({
                v: 1,
                type: 'revision',
                revision,
                project: this.#project,
            })
        })
    }

    /** The committed revision `event.n`'s declarations are on disk: read them once the build's turn is over. */
    types(event: unknown): void {
        this.#guard(() => {
            const n = this.#reader.types(event)
            setImmediate(() => {
                this.#guard(() => {
                    const files = this.#tree.changed()
                    if (files) this.#send({ v: 1, type: 'types', n, files })
                })
            })
        })
    }

    #apply(
        end: EndView,
        running: Pick<RunningMutation, 'phase' | 'files' | 'live'>
    ): RevisionInfo {
        const base = {
            n: end.n,
            phase: running.phase,
            files: running.files,
            wallMs: Math.round(end.wallMs * 10) / 10,
        }
        if (end.status === 'committed') {
            this.#project = projectOf(end.n, end.revision, this.#committed)
            this.#committed = end.revision
            return {
                ...base,
                status: 'committed',
                stages: end.revision.stages,
                diagnostics: end.revision.diagnostics,
            }
        }
        return {
            ...base,
            status: 'failed',
            // The revision the commit refused has its own stages; a build that threw has only what closed while it ran.
            stages: end.refused?.stages ?? running.live,
            failure: end.failure,
        }
    }

    #guard(work: () => void): void {
        try {
            work()
        } catch (error) {
            this.#send({
                v: 1,
                type: 'session.error',
                code: error instanceof ReadError ? 'OBSERVER' : 'INTERNAL',
                message: error instanceof Error ? error.message : String(error),
            })
        }
    }
}
