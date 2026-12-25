import { TxError, type TxDiagnostic } from '@tailwind-x/model'
import { formatDiagnostics } from '../diagnostics.ts'
import type { HostSessionRevision, HostStageTiming } from '../session_port.ts'
import type { TxViteOptions } from './vite_plugin.ts'

/**
 * The Vite plugin's private observer: the repository playground (`app/playground`) passes one to `tx()` under
 * `OBSERVER_KEY` to show how each change was built. It is not public API: the key stays out of `TxViteOptions`, and
 * a plugin given no observer runs exactly as before (no stage listener is even passed to the session). The observer
 * receives copies (`ObservedRevision`), never the engine's own objects; every call is synchronous and isolated (what
 * it throws is discarded), and the plugin never awaits or reads a result, so an observer cannot change a build
 * (session reference §14).
 */
export const OBSERVER_KEY: unique symbol = Symbol.for(
    'tailwind-x.vite.observer.v1'
)

/** A stage of the session's work as it closes: a build's stages, or the types and warm work after a commit. */
export type ObservedStage = HostStageTiming

/** One entry of a revision. */
export interface ObservedEntry {
    readonly id: string
    /** The entry's CSS file, absolute. */
    readonly cssEntry: string
    /** The entry's CSS as the revision holds it: what the plugin serves once the revision is committed. */
    readonly css: string
    /** Every candidate the CSS was built for. */
    readonly candidates: readonly string[]
    /** The Tailwind version the entry was built with. */
    readonly tailwind: string
    readonly diagnostics: readonly TxDiagnostic[]
}

/** A revision the session built: its entries in entry order, its own diagnostics, stages and wall time. */
export interface ObservedRevision {
    readonly entries: readonly ObservedEntry[]
    readonly diagnostics: readonly TxDiagnostic[]
    readonly stages: readonly ObservedStage[]
    readonly wallMs: number
}

/** Why a mutation failed: its diagnostics in source order, or an error that carries none, as the host prints it. */
export type ObservedFailure =
    | {
          readonly kind: 'diagnostics'
          readonly diagnostics: readonly [TxDiagnostic, ...TxDiagnostic[]]
      }
    | { readonly kind: 'error'; readonly message: string }

/** A mutation starts: the session's first build (`start`, no files) or an apply of file events (absolute paths). */
export interface ObservedStart {
    readonly n: number
    readonly phase: 'start' | 'apply'
    readonly files: readonly string[]
}

/** A mutation ended. `wallMs` runs from its start to here, waiting in the session's queue included. */
export type ObservedEnd =
    | {
          readonly n: number
          readonly status: 'committed'
          /** The revision it committed. */
          readonly revision: ObservedRevision
          readonly wallMs: number
      }
    | {
          readonly n: number
          readonly status: 'failed'
          readonly failure: ObservedFailure
          /** The committed revision, which stays (`null` before the first commit). */
          readonly committed: ObservedRevision | null
          /** The revision it built and the commit refused (`null` when the build itself threw). */
          readonly refused: ObservedRevision | null
          readonly wallMs: number
      }

/** The `.tx/` types of mutation `n`'s committed revision are on disk (a dev server's work after the commit). */
export interface ObservedTypes {
    readonly n: number
}

/** What the playground hears; each method is optional. */
export interface TxViteObserver {
    start?(event: ObservedStart): void
    /** A stage closed. Work after a commit can close a stage while a later mutation waits, so it names none. */
    stage?(timing: ObservedStage): void
    end?(event: ObservedEnd): void
    types?(event: ObservedTypes): void
}

/** Whether a member read from a candidate observer is absent or a function. */
const callable = (member: unknown): boolean =>
    member === undefined || typeof member === 'function'

/** Whether `value` is an observer: an object whose present methods are functions. */
function isObserver(value: unknown): value is TxViteObserver {
    if (typeof value !== 'object' || value === null) return false
    return (
        callable('start' in value ? value.start : undefined) &&
        callable('stage' in value ? value.stage : undefined) &&
        callable('end' in value ? value.end : undefined) &&
        callable('types' in value ? value.types : undefined)
    )
}

/** A begun mutation: closed once, as committed or failed. */
export interface ObservedMutation {
    committed(revision: HostSessionRevision): void
    failed(
        error: unknown,
        committed: HostSessionRevision | null,
        refused: HostSessionRevision | null
    ): void
}

/** The observer one `tx()` was given, numbering the mutations of each session the plugin starts. */
export class ObserverRelay {
    readonly #observer: TxViteObserver | null
    readonly #root: () => string
    readonly #now: () => number
    /** The number of the last mutation begun in the current session. */
    #n = 0
    /** Each committed revision's mutation number. */
    #numbers = new WeakMap<HostSessionRevision, number>()
    /** Each revision's copy, made once. */
    #copies = new WeakMap<HostSessionRevision, ObservedRevision>()
    /** The last mutation whose types were announced. */
    #typed = 0

    /** Throws TX0001 when the value under `OBSERVER_KEY` is not an observer: a playground bug, not a build's. */
    constructor(
        options: TxViteOptions,
        root: () => string,
        now: () => number = () => performance.now()
    ) {
        // The key is not part of `TxViteOptions`: whatever is under it is read as unknown and checked.
        const given: unknown = (
            options as TxViteOptions & { readonly [OBSERVER_KEY]?: unknown }
        )[OBSERVER_KEY]
        if (given !== undefined && !isObserver(given))
            throw new TxError(
                'TX0001',
                'the private observer of tx() must be an object whose start, stage, end and types are functions'
            )
        this.#observer = given ?? null
        this.#root = root
        this.#now = now
    }

    /** Whether `tx()` was given an observer: without one the plugin passes the session no listener at all. */
    get observing(): boolean {
        return this.#observer !== null
    }

    /** The session's stage listener: absent without an observer, so the session runs as it does for any app. */
    get onStage(): ((timing: HostStageTiming) => void) | undefined {
        const observer = this.#observer
        if (observer === null) return undefined
        return (timing) =>
            this.#call(() =>
                observer.stage?.({
                    stage: timing.stage,
                    ms: timing.ms,
                    notes: { ...timing.notes },
                })
            )
    }

    /** A new session: its first mutation is number 1. */
    restart(): void {
        this.#n = 0
        this.#typed = 0
        this.#numbers = new WeakMap()
        this.#copies = new WeakMap()
    }

    /** Announces a mutation of `files` and returns what closes it. */
    begin(files: readonly string[]): ObservedMutation {
        const n = ++this.#n
        const started = this.#now()
        const observer = this.#observer
        if (observer !== null)
            this.#call(() =>
                observer.start?.({
                    n,
                    phase: n === 1 ? 'start' : 'apply',
                    files: [...files],
                })
            )
        return {
            committed: (revision) => {
                this.#numbers.set(revision, n)
                if (observer === null) return
                const wallMs = this.#now() - started
                this.#call(() =>
                    observer.end?.({
                        n,
                        status: 'committed',
                        revision: this.#copy(revision),
                        wallMs,
                    })
                )
            },
            failed: (error, committed, refused) => {
                if (observer === null) return
                const wallMs = this.#now() - started
                this.#call(() =>
                    observer.end?.({
                        n,
                        status: 'failed',
                        failure: this.#failure(error),
                        committed: committed && this.#copy(committed),
                        refused: refused && this.#copy(refused),
                        wallMs,
                    })
                )
            },
        }
    }

    /** The types of `current`, the committed revision, are on disk. Never throws: it runs in the session's queue. */
    typesWritten(current: HostSessionRevision | null): void {
        const n = current === null ? undefined : this.#numbers.get(current)
        if (n === undefined || n <= this.#typed) return
        this.#typed = n
        const observer = this.#observer
        if (observer !== null) this.#call(() => observer.types?.({ n }))
    }

    #copy(revision: HostSessionRevision): ObservedRevision {
        const known = this.#copies.get(revision)
        if (known !== undefined) return known
        const copy: ObservedRevision = {
            entries: [...revision.entries].map(([id, entry]) => ({
                id,
                cssEntry: entry.spec.css,
                css: entry.css,
                candidates: [...entry.candidates],
                tailwind: entry.tailwind.version,
                diagnostics: [...entry.diagnostics],
            })),
            diagnostics: [...revision.diagnostics],
            stages: revision.stages.map((timing) => ({
                stage: timing.stage,
                ms: timing.ms,
                notes: { ...timing.notes },
            })),
            wallMs: revision.wallMs,
        }
        this.#copies.set(revision, copy)
        return copy
    }

    #failure(error: unknown): ObservedFailure {
        if (!(error instanceof TxError))
            return {
                kind: 'error',
                message: formatDiagnostics(error, this.#root()),
            }
        const [first = error.diagnostic, ...rest] = error.diagnostics
        return { kind: 'diagnostics', diagnostics: [first, ...rest] }
    }

    #call(notify: () => void): void {
        try {
            notify()
        } catch {
            // The observer's own failure is discarded: it never reaches the build.
        }
    }
}
