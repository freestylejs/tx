/**
 * `TailwindHost` over a killable child process (architecture §6, §9). The child spawns on the first request; every request
 * has a deadline; a deadline, crash, exit or rejected message stops the child and rejects with a typed TX1406 error,
 * and the next request spawns a fresh one. Every message is a format-1 record validated on receipt. Before a state
 * loads, the host's recorded reads are checked, so an edited plugin, config, helper or Tailwind package respawns the
 * child instead of asking for a restart. A dev session may ready one standby child holding Level 1 alone
 * (`standby`): the next fresh child is that one when its reads still hold, so a respawn starts with Level 1 in memory.
 * Once readied, the host keeps one: a promoted standby is replaced at once, and one still reading Level 1 is awaited.
 * A request answered under the loaded state never reaches a child that has not loaded one since the host loaded a state
 * (a respawn after a changed read or a crash, the standby included): it fails `not-loaded`, so the caller loads the state
 * again instead of reading a fresh child's Level 1 as the state's.
 */
import {
    type EntrySource,
    envelopeOf,
    parseHostResult,
    HostReady,
    HostRequest,
    type HostRequestBody,
    type FactOptions,
    type HostRequestKind,
    HostResponse,
    type HostResults,
    type HostReply,
    type ReadSet,
    type ScanContent,
    type SourceEntry,
    type LevelOneOptions,
    type LevelTwoIdentity,
    type TailwindHost,
} from '@tailwind-x/model'
import { DEFAULT_HOST_DEADLINES, type HostDeadlines } from './deadlines.ts'
import { sameStandby, type StandbyRequest, standbyReplaced } from './standby.ts'
import { messageOf, type VerifiedHostReads } from './wire.ts'
import {
    HostDeadlineError,
    HostDisposedError,
    HostExitError,
    HostProtocolError,
    HostRequestError,
} from './errors.ts'
import {
    environmentIdentity,
    type HostClock,
    type HostProcess,
    type HostSpawner,
    systemClock,
} from './process.ts'
import { FileReadSetCheck, type ReadSetCheck } from './read_set_check.ts'

export { DEFAULT_HOST_DEADLINES, type HostDeadlines }

export interface ChildTailwindHostOptions {
    readonly spawner: HostSpawner
    readonly clock?: HostClock
    readonly deadlines?: Partial<HostDeadlines>
    readonly readSetCheck?: ReadSetCheck
}

interface Pending {
    settle(response: HostResponse): void
    fail(error: Error): void
}

interface Live {
    readonly process: HostProcess
    readonly ready: Promise<void>
    isReady: boolean
    readonly pending: Map<number, Pending>
    /** The root the child writes its read set against, mirroring the child's own rule (`service.ts`). */
    root: string | null
    /** The child's reads as of its last reply. */
    known: ReadSet | null
    /** A standby's Level 1 read and read set: settles, never rejecting, once it is ready or stopped. */
    readying: Promise<void> | null
    /** Whether this child holds a loaded state (its last `loadState` succeeded). */
    loaded: boolean
    /** The session environment it was spawned in (`environmentIdentity`): a plugin it loads reads those values. */
    readonly environment: string
}

/**
 * The requests a child answers under its loaded state's knowledge or compiler, or for that state (`stateReads`: a
 * child that holds none has no reads of it to report).
 */
const UNDER_STATE: ReadonlySet<HostRequestKind> = new Set<HostRequestKind>([
    'level2',
    'themeValues',
    'facts',
    'candidateForms',
    'build',
    'buildExact',
    'authoredCss',
    'evidence',
    'stateReads',
])

type Body<K extends HostRequestKind> = Extract<HostRequestBody, { kind: K }>

export class ChildTailwindHost implements TailwindHost {
    readonly #spawner: HostSpawner
    readonly #clock: HostClock
    readonly #deadlines: HostDeadlines
    readonly #check: ReadSetCheck
    #live: Live | null = null
    /** A child readied with Level 1 alone, which has run no user code: the next fresh child (`#ensure`). */
    #standby: Live | null = null
    /** The last standby request: a promoted standby is replaced by one readied with it. */
    #standbyRequest: StandbyRequest | null = null
    #nextId = 1
    #spawns = 0
    /** Whether a state was loaded on a child of this host: from then on a request under it needs a child holding one. */
    #stateLoaded = false
    #disposed = false
    /** The read set `#call`'s preflight check verified against disk in the current call; cleared on consume or next call. */
    #verifiedInCall: VerifiedHostReads | null = null

    constructor(options: ChildTailwindHostOptions) {
        this.#spawner = options.spawner
        this.#clock = options.clock ?? systemClock
        this.#deadlines = { ...DEFAULT_HOST_DEADLINES, ...options.deadlines }
        this.#check = options.readSetCheck ?? new FileReadSetCheck()
    }

    /** How many children this host has spawned. */
    get spawns(): number {
        return this.#spawns
    }

    /** Whether a standby is ready to be the next fresh child: its Level 1 read and its reads known. */
    get standbyReady(): boolean {
        const standby = this.#standby
        return (
            standby !== null &&
            standby.isReady &&
            standby.pending.size === 0 &&
            standby.known !== null
        )
    }

    /** The live child's process id, `undefined` when none runs. */
    get pid(): number | undefined {
        return this.#live?.process.pid
    }

    /** Returns and clears the read set verified against disk by the most recent `#call`'s preflight check. */
    consumeVerifiedReads(): VerifiedHostReads | null {
        const verified = this.#verifiedInCall
        this.#verifiedInCall = null
        return verified
    }

    async loadState(root: string, entry: EntrySource) {
        try {
            return await this.#call({ kind: 'loadState', root, entry })
        } catch (error) {
            // A failed load can leave failed module records in the host's cache (Node caches a failed import):
            // the next load starts in a fresh host.
            this.restart()
            throw error
        }
    }

    level1(root: string, options: LevelOneOptions = {}) {
        return this.#call({
            kind: 'level1',
            root,
            stored: options.stored ?? null,
            prefix: options.prefix ?? null,
            summary: options.summary ?? false,
        })
    }

    level2(): Promise<HostReply<HostResults['level2']>>
    level2(options: {
        readonly summary: false
    }): Promise<HostReply<LevelTwoIdentity>>
    level2(options?: {
        readonly summary: false
    }): Promise<HostReply<HostResults['level2'] | LevelTwoIdentity>> {
        return this.#call({ kind: 'level2', summary: options === undefined })
    }

    themeValues(values: string) {
        return this.#call({ kind: 'themeValues', values })
    }

    facts(candidates: readonly string[], options: FactOptions = {}) {
        return this.#call({
            kind: 'facts',
            candidates: [...candidates],
            bundles: (options.bundles ?? []).map((bundle) => [...bundle]),
            suggest: options.suggest ?? false,
            ...(options.answers === undefined
                ? {}
                : { answers: options.answers }),
            rules: options.rules ?? false,
            ...(options.forms ? { forms: true } : {}),
            ...(options.committedRules === undefined
                ? {}
                : { committedRules: options.committedRules }),
        })
    }

    build(candidates: readonly string[]) {
        return this.#call({ kind: 'build', candidates: [...candidates] })
    }

    buildExact(candidates: readonly string[], inline: boolean) {
        return this.#call({
            kind: 'buildExact',
            candidates: [...candidates],
            inline,
        })
    }

    authoredCss(foundation: string) {
        return this.#call({ kind: 'authoredCss', foundation })
    }

    scan(
        root: string,
        files: readonly string[],
        contents: readonly ScanContent[]
    ) {
        return this.#call({
            kind: 'scan',
            root,
            files: [...files],
            contents: [...contents],
        })
    }

    files(root: string, sources: readonly SourceEntry[], auto: boolean) {
        return this.#call({ kind: 'files', root, sources: [...sources], auto })
    }

    evidence() {
        return this.#call({ kind: 'evidence' })
    }

    environment(root: string, packages: readonly string[]) {
        return this.#call({
            kind: 'environment',
            root,
            packages: [...packages],
        })
    }

    async config(root: string, path: string) {
        try {
            return await this.#call({ kind: 'config', root, path })
        } catch (error) {
            // A failed config import stays in the child's module cache: correcting the file must reach a fresh one.
            this.restart()
            throw error
        }
    }

    async readSet(): Promise<HostReply<ReadSet>> {
        const ensured = this.#ensure()
        const live = ensured instanceof Promise ? await ensured : ensured
        const reply = await this.#requestOn(live, { kind: 'readSet' })
        live.known = reply.result
        return reply
    }

    stateReads() {
        return this.#call({ kind: 'stateReads' })
    }

    candidateForms(candidates: readonly string[]) {
        return this.#call({
            kind: 'candidateForms',
            candidates: [...candidates],
        })
    }

    reset() {
        return this.#call({ kind: 'reset' })
    }

    /**
     * Readies one standby child holding Level 1 of `root`'s Tailwind from its store record (`options.stored`): it runs
     * Tailwind's own stylesheet only, never user code. The next fresh child is the standby when its reads (the
     * Tailwind package's) still hold, awaited while it still reads Level 1; otherwise it is stopped and a child spawns
     * as before. From then on the host keeps one: a promoted standby is replaced at once with this request, and a
     * standby readied with another request is replaced by this one. A standby that fails is stopped silently: nothing
     * depends on it.
     */
    standby(root: string, options: LevelOneOptions = {}): void {
        if (this.#disposed) return
        const request = { root, options }
        const kept = this.#standbyRequest
        this.#standbyRequest = request
        if (this.#standby !== null) {
            if (kept !== null && sameStandby(kept, request)) return
            this.#stop(this.#standby, standbyReplaced('request changed'))
        }
        this.#readyStandby(request)
    }

    #readyStandby({ root, options }: StandbyRequest): void {
        const standby = this.#spawn()
        standby.root = root
        this.#standby = standby
        standby.readying = this.#requestOn(standby, {
            kind: 'level1',
            root,
            stored: options.stored ?? null,
            prefix: options.prefix ?? null,
            summary: false,
        })
            .then(() => this.#requestOn(standby, { kind: 'readSet' }))
            .then((reply) => {
                standby.known = reply.result
            })
            .catch((error: unknown) => {
                this.#stop(
                    standby,
                    error instanceof Error ? error : new Error(String(error))
                )
            })
    }

    /** Stops the live child, if any; the next request starts a fresh one. */
    restart(): void {
        const live = this.#live
        if (live === null) return
        this.#stop(
            live,
            new HostExitError({
                exitCode: null,
                signal: 'SIGKILL',
                output: 'restart',
            })
        )
    }

    /**
     * Stops the host for good: an idle child is asked to exit (within its short deadline), a busy or starting one is
     * killed. A live IPC pipe would keep the session's process running.
     */
    async dispose(): Promise<void> {
        if (this.#disposed) return
        const live = this.#live
        if (live !== null && live.isReady && live.pending.size === 0)
            await this.#requestOn(live, { kind: 'dispose' }).catch(() => {})
        this.#disposed = true
        this.restart()
        if (this.#standby !== null)
            this.#stop(this.#standby, new HostDisposedError())
    }

    /**
     * A request, whichever comes first, under the same reload rule: a live child whose recorded reads no longer
     * hold is replaced before the request, and the reads the reply reports are learned for the next check.
     */
    async #call<K extends HostRequestKind>(
        body: Body<K>
    ): Promise<HostReply<HostResults[K]>> {
        this.#verifiedInCall = null
        const stale = this.#live
        if (stale !== null && stale.known !== null && stale.root !== null) {
            if (this.#check.firstChanged(stale.root, stale.known) !== null)
                this.restart()
            else if (stale.process.pid !== undefined)
                this.#verifiedInCall = {
                    root: stale.root,
                    readSet: stale.known,
                    pid: stale.process.pid,
                }
        }
        // Synchronous unless a standby still reads Level 1: the request and its deadline start with the call.
        const ensured = this.#ensure()
        const live = ensured instanceof Promise ? await ensured : ensured
        const request: HostRequestBody = body
        if (UNDER_STATE.has(request.kind) && this.#stateLoaded && !live.loaded)
            throw new HostRequestError({
                reason: 'not-loaded',
                message:
                    'the Tailwind host respawned since the state loaded (a read file changed, or it stopped): load the state again',
            })
        if (request.kind === 'loadState') {
            live.root = request.root
            live.loaded = false
        } else if (request.kind === 'level1' || request.kind === 'config')
            live.root ??= request.root
        const reply = await this.#requestOn(live, body)
        if (request.kind === 'loadState') {
            live.loaded = true
            this.#stateLoaded = true
        }
        if (this.#live === live) {
            const result = reply.result as { readSet?: ReadSet }
            if (body.kind === 'loadState' || body.kind === 'config')
                live.known = result.readSet ?? null
            else if (live.known?.digest !== reply.readSetDigest)
                live.known =
                    (
                        await this.#requestOn(live, { kind: 'readSet' }).catch(
                            () => null
                        )
                    )?.result ?? live.known
        }
        return reply
    }

    /** A request to the child `live`, under its kind's deadline. */
    #requestOn<K extends HostRequestKind>(
        live: Live,
        body: Body<K>
    ): Promise<HostReply<HostResults[K]>> {
        if (this.#disposed) return Promise.reject(new HostDisposedError())
        const started = this.#clock.now()
        const kind: K = body.kind
        const deadline = this.#deadlines[kind]
        const id = this.#nextId++
        return new Promise((resolve, reject) => {
            let settled = false
            const finish = (): boolean => {
                if (settled) return false
                settled = true
                cancel()
                live.pending.delete(id)
                return true
            }
            const cancel = this.#clock.schedule(deadline, () => {
                if (!finish()) return
                const error = new HostDeadlineError(kind, deadline)
                this.#stop(live, error)
                reject(error)
            })
            live.pending.set(id, {
                settle: (response) => {
                    if (!finish()) return
                    if (!response.ok) {
                        reject(new HostRequestError(response.failure))
                        return
                    }
                    let result: HostResults[K]
                    try {
                        result = parseHostResult(
                            body,
                            response.result
                        ) as HostResults[K]
                    } catch (error) {
                        const rejected = new HostProtocolError(messageOf(error))
                        this.#stop(live, rejected)
                        reject(rejected)
                        return
                    }
                    resolve({
                        result,
                        readSetDigest: response.readSetDigest,
                        computeMs: response.computeMs,
                        totalMs: this.#clock.now() - started,
                    })
                },
                fail: (error) => {
                    if (finish()) reject(error)
                },
            })
            live.ready.then(
                () => {
                    if (settled) return
                    try {
                        live.process.send(
                            envelopeOf(HostRequest, {
                                ...body,
                                id,
                            } as HostRequest)
                        )
                    } catch (error) {
                        this.#stop(
                            live,
                            new HostExitError({
                                exitCode: null,
                                signal: null,
                                output: messageOf(error),
                            })
                        )
                    }
                },
                () => {
                    // the exit listener has already failed every pending request
                }
            )
        })
    }

    /**
     * The live child. A fresh one is the standby when its reads still hold, awaited while it still reads Level 1 (a
     * fresh child would read it too, later), and the next standby is readied at once; else a new child spawns.
     */
    #ensure(): Live | Promise<Live> {
        for (;;) {
            // A disposed host spawns nothing: the child would outlive it.
            if (this.#disposed) throw new HostDisposedError()
            if (this.#live !== null) return this.#live
            const standby = this.#standby
            if (standby === null) return (this.#live = this.#spawn())
            if (standby.known === null && standby.readying !== null)
                return standby.readying.then(() => this.#ensure())
            this.#standby = null
            if (this.#holds(standby)) {
                this.#live = standby
                if (this.#standbyRequest !== null)
                    this.#readyStandby(this.#standbyRequest)
                return standby
            }
            this.#stop(standby, standbyReplaced('standby not ready or stale'))
        }
    }

    /**
     * Whether a readied standby can be the next fresh child: idle, spawned in the session's environment as it is now
     * (a plugin would read the old values otherwise), and its reads (the Tailwind package's) still hold.
     */
    #holds(standby: Live): boolean {
        return (
            standby.isReady &&
            standby.environment === environmentIdentity() &&
            standby.pending.size === 0 &&
            standby.known !== null &&
            standby.root !== null &&
            this.#check.firstChanged(standby.root, standby.known) === null
        )
    }

    /** A new child; requests wait for its ready message. */
    #spawn(): Live {
        const environment = environmentIdentity()
        const process = this.#spawner.spawn()
        this.#spawns += 1
        const pending = new Map<number, Pending>()
        let markReady!: () => void
        let markFailed!: (error: Error) => void
        const ready = new Promise<void>((resolve, reject) => {
            markReady = resolve
            markFailed = reject
        })
        ready.catch(() => {})
        const live: Live = {
            process,
            ready,
            isReady: false,
            pending,
            root: null,
            known: null,
            readying: null,
            loaded: false,
            environment,
        }
        process.onMessage((message) => {
            try {
                if (!live.isReady) {
                    HostReady.from(message)
                    live.isReady = true
                    markReady()
                    return
                }
                const response = HostResponse.from(message)
                pending.get(response.id)?.settle(response)
            } catch (error) {
                const rejected = new HostProtocolError(messageOf(error))
                markFailed(rejected)
                this.#stop(live, rejected)
            }
        })
        process.onExit((detail) => {
            const error = new HostExitError(detail)
            markFailed(error)
            this.#stop(live, error)
        })
        return live
    }

    /** Kills `live` (if it is still running) and fails what it still owes. */
    #stop(live: Live, error: Error): void {
        this.#verifiedInCall = null
        if (this.#live === live) this.#live = null
        if (this.#standby === live) this.#standby = null
        live.process.kill()
        for (const pending of live.pending.values()) pending.fail(error)
    }
}
