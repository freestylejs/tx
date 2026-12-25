import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import {
    InputMatcher,
    type FileChange,
    type TxWatchPlan,
} from '@tailwind-x/session'
import type { HotUpdateOptions, Plugin, ResolvedConfig } from 'vite'
import { formatDiagnostics } from '../diagnostics.ts'
import { LibraryCss, type LibraryCssDecision } from '../library_css.ts'
import {
    moduleGraphFileOf,
    type PlatformPath,
    sessionFileOf,
} from '../requests.ts'
import type {
    HostSession,
    HostSessionFactory,
    HostSessionRevision,
} from '../session_port.ts'
import { ObserverRelay } from './observer.ts'
import { liveSessionOptions, type TxViteOptions } from './options.ts'
import { PlanWatch, type PathWatcher } from './plan_watch.ts'
import { ErrorPresenter } from './presentation.ts'
import { type CssRoutes, sourceFileOf } from './routing.ts'
import {
    affectedModules,
    committedText,
    type AppliedEvent,
    type ModuleGraphView,
    type ModuleNode,
} from './revision_modules.ts'
import { buildSuccessor, sessionRoutes } from './session_successor.ts'
import { DeliveryPlugin, type TxServing, withoutFrame } from './serving.ts'
import {
    registerVitestCacheKey,
    type VitestAwarePlugin,
    vitestCacheKey,
} from './vitest_cache.ts'

export type { TxViteOptions } from './options.ts'

const EVENT_KINDS: Record<HotUpdateOptions['type'], FileChange['kind']> = {
    create: 'add',
    update: 'change',
    delete: 'unlink',
}

/** A dev environment's module graph, as the plugin invalidates it when Vite's HMR is off. */
interface InvalidatedGraph extends ModuleGraphView {
    invalidateModule(node: ModuleNode): void
}

/** What the plugin reads of Vite's dev server: its HMR switch, its file watcher, its environments' module graphs. */
interface WatchedServer {
    readonly config: { readonly server: { readonly hmr?: unknown } }
    readonly watcher: PathWatcher & {
        on(
            event: 'add' | 'change' | 'unlink',
            listener: (file: string) => void
        ): unknown
    }
    readonly environments: Readonly<
        Record<string, { readonly moduleGraph: InvalidatedGraph }>
    >
}

/** The watcher events the plugin applies when Vite's HMR is off; each is the session's change kind of the same name. */
const WATCHER_EVENTS = [
    'add',
    'change',
    'unlink',
] as const satisfies readonly FileChange['kind'][]

/** The key of a hook called with no Vite environment (a direct call). */
const NO_ENVIRONMENT = {}

/**
 * The Vite host's live serving (session reference §14, Live): the session
 * compiles; Vite owns module invalidation and delivery. Two plugins, each
 * absent under a Frame: the compiler (an entry module's bytes become its
 * residual, and a file event applies a revision whose changed modules and CSS
 * are returned to Vite's HMR, or invalidated in Vite's module graphs when its
 * HMR is off) and the delivery plugin, which serves an entry's
 * CSS file from the committed revision. A failed revision keeps the last
 * committed one. Before the first commit, a failed revision's modules and CSS
 * entries fail their requests with the kept failure (Vite's overlay), so no
 * authoring module is served raw.
 *
 * A session lives until Vite closes the bundle. Vite can still call a hook of an
 * environment it closed (a watcher event during shutdown): such a hook starts no
 * session, so nothing outlives the server. `buildStart` opens its environment
 * again (a watch rebuild); a restarted server's environments are new ones.
 */
export class TxVitePlugin implements TxServing {
    readonly #options: TxViteOptions
    readonly #start: HostSessionFactory
    /** How the platform spells files: Vite names them with `/`, the session as `path` resolves them. */
    readonly #platform: PlatformPath
    #config: ResolvedConfig | null = null
    #session: Promise<HostSession> | null = null
    /** The started session, once `#session` settled: what delivery reads. */
    #started: HostSession | null = null
    #routes: CssRoutes | null = null
    /** The session after its first commit; in dev a failed commit is reported and served as an error. */
    #ready: Promise<HostSession> | null = null
    #failure: unknown = null
    /** One apply per file event, shared by every environment that reports it. */
    readonly #events = new Map<string, Promise<AppliedEvent | null>>()
    readonly #presenter = new ErrorPresenter(() => this.#root())
    /** Environments whose bundle Vite closed, until their next `buildStart`. */
    readonly #closed = new WeakSet<object>()
    /** Each environment's one-shot types render: `buildStart` starts it, `generateBundle` waits for it. */
    readonly #types = new WeakMap<object, Promise<unknown>>()
    /** With Vite's HMR off: the watcher events applied so far, in order; a CSS request waits for them. */
    #watched: Promise<void> = Promise.resolve()
    #eventQueue: Promise<unknown> = Promise.resolve()
    #replacement: TxWatchPlan | null = null
    #matcher: InputMatcher | null = null
    /** A dev server's watch of the session's plan outside its root; `null` in a build. */
    #planWatch: PlanWatch | null = null
    /** The committed revision whose plan the watcher last followed (`undefined`: none followed yet). */
    #followed: HostSessionRevision | null | undefined = undefined
    /** The private observer `tx()` was given (`OBSERVER_KEY`), if any. */
    readonly #observed: ObserverRelay

    constructor(
        options: TxViteOptions,
        start: HostSessionFactory,
        platform: PlatformPath = path
    ) {
        this.#options = options
        this.#start = start
        this.#platform = platform
        this.#observed = new ObserverRelay(options, () => this.#root())
    }

    plugins(): Plugin[] {
        return [
            this.#compiler(),
            new DeliveryPlugin('tailwind-x:css', this, withoutFrame).plugin(),
        ]
    }

    async ready(environment?: object): Promise<void> {
        this.#assertOpen(environment)
        await this.#whenReady()
        await this.#watched
        await this.#eventQueue
        this.#assertOpen(environment)
    }

    entryOfCssFile(file: string): string | null {
        return this.#routes?.entryOf(file) ?? null
    }

    css(entryId: string): string {
        const session = this.#started!
        if (session.current === null && this.#failure !== null)
            throw this.#asError(this.#failure)
        return session.css(entryId)
    }

    libraryCss(file: string): LibraryCssDecision {
        const session = this.#started
        if (session?.linkedPackages === undefined) return { kind: 'keep' }
        let code: string
        try {
            code = fs.readFileSync(file, 'utf8')
        } catch {
            return { kind: 'keep' }
        }
        try {
            return new LibraryCss({
                linkedPackages: () => session.linkedPackages!(),
            }).decide(file, code)
        } catch (error) {
            throw this.#asError(error)
        }
    }

    #compiler(): VitestAwarePlugin {
        const onHotUpdate = (
            options: HotUpdateOptions,
            environment: { readonly moduleGraph: ModuleGraphView }
        ) => this.#hotUpdate(options, environment)
        const onBuildStart = (environment: object | undefined) =>
            this.#buildStart(environment)
        const onTransform = (
            code: string,
            id: string,
            environment: object | undefined
        ) => this.#transform(code, id, environment)
        const onGenerateBundle = (environment: object | undefined) =>
            this.#generateBundle(environment)
        const onCloseBundle = (environment: object | undefined) =>
            this.#closeBundle(environment)
        return {
            name: 'tailwind-x:compiler',
            enforce: 'pre',
            apply: withoutFrame,
            configResolved: (config) => {
                this.#config = config
            },
            configureVitest: (context) => {
                registerVitestCacheKey(context, ({ id }) =>
                    vitestCacheKey(id, this.#platform, this.#started, (file) =>
                        this.entryOfCssFile(file)
                    )
                )
            },
            configureServer: (server) => {
                this.#watch(server)
            },
            async buildStart() {
                await onBuildStart(this.environment)
            },
            async transform(code, id) {
                return onTransform(code, id, this.environment)
            },
            async hotUpdate(options) {
                return onHotUpdate(options, this.environment)
            },
            async generateBundle() {
                await onGenerateBundle(this.environment)
            },
            async closeBundle() {
                await onCloseBundle(this.environment)
            },
        }
    }

    async #buildStart(environment: object | undefined): Promise<void> {
        this.#closed.delete(keyOf(environment))
        const session = await this.#whenReady()
        if (session !== this.#started) return
        if (!this.#isBuild()) return
        if (this.#failure !== null) throw this.#asError(this.#failure)
        // A one-shot build writes its types before it exits (architecture §8): they render while Vite transforms and
        // bundles, and `generateBundle` waits for them, so a failed render still stops the write.
        const types = session.renderTypes()
        types.catch(() => {})
        this.#types.set(keyOf(environment), types)
    }

    /** The environment's one-shot types are written before its bundle is: a failed render fails the build. */
    async #generateBundle(environment: object | undefined): Promise<void> {
        const types = this.#types.get(keyOf(environment))
        this.#types.delete(keyOf(environment))
        await types
    }

    async #transform(
        code: string,
        id: string,
        environment: object | undefined
    ) {
        const file = sourceFileOf(id, this.#platform)
        if (file === null || this.#closed.has(keyOf(environment))) return null
        await this.#whenReady()
        await this.#eventQueue
        const session = this.#started
        if (session === null) return null
        // Before the first commit, the revision that failed to commit names what the session compiles.
        const { current, rejected } = session
        if (committedText(current ?? rejected, file) === undefined) return null
        if (committedText(current, file) !== code) {
            // The kept failure read these very bytes: building them again would fail the same way.
            if (
                current === null &&
                this.#failure !== null &&
                committedText(rejected, file) === code
            )
                throw this.#asError(this.#failure)
            if (this.#replacement !== null) throw this.#asError(this.#failure)
            await this.#apply(session, [{ file, kind: 'change' }])
            // Vite closed the session while it applied: it serves nothing more.
            if (session !== this.#started) return null
            if (committedText(session.current, file) !== code)
                throw this.#asError(
                    this.#failure ??
                        new Error(`${file} changed while it was compiled`)
                )
        }
        const residual = session.transform(file, code)
        if (residual === null) return null
        // The map is V3 with one source, the file; Vite chains it with the framework's own.
        return {
            code: residual.code,
            map: residual.map && {
                ...residual.map,
                sources: [...residual.map.sources],
                sourcesContent: [...residual.map.sourcesContent],
                names: [...residual.map.names],
            },
        }
    }

    /** Vite closed the environment's bundle: its session is disposed, and its late hooks start none. */
    async #closeBundle(environment: object | undefined): Promise<void> {
        this.#closed.add(keyOf(environment))
        const session = this.#session
        this.#session = null
        this.#started = null
        this.#routes = null
        this.#ready = null
        this.#replacement = null
        this.#matcher = null
        this.#followed = undefined
        if (session) await (await session).dispose()
    }

    #assertOpen(environment: object | undefined): void {
        if (this.#closed.has(keyOf(environment)))
            throw new TxError(
                'TX0001',
                'Vite closed this environment: tailwind-x serves nothing more in it'
            )
    }

    async #hotUpdate(
        options: HotUpdateOptions,
        environment: { readonly moduleGraph: ModuleGraphView }
    ): Promise<ModuleNode[] | undefined> {
        if (this.#closed.has(keyOf(environment))) return undefined
        if (this.#matcher !== null && !this.#planned(options.file))
            return undefined
        const session = await this.#whenReady()
        if (
            this.#closed.has(keyOf(environment)) ||
            session !== this.#started ||
            !this.#planned(options.file) ||
            this.#owned(session, options.file)
        )
            return undefined
        const key = `${options.file}\u0000${options.timestamp}`
        let applied = this.#events.get(key)
        if (!applied) {
            applied = this.#applyEvent({
                file: sessionFileOf(options.file, this.#platform),
                kind: EVENT_KINDS[options.type],
            })
            this.#events.set(key, applied)
            const cleanup = () => {
                setTimeout(() => this.#events.delete(key), 1000).unref()
            }
            void applied.then(cleanup, cleanup)
        }
        const event = await applied
        return event === null
            ? []
            : affectedModules(
                  options.modules,
                  environment.moduleGraph,
                  event,
                  this.#platform
              )
    }

    /** Both watcher modes follow the session plan; with HMR off, TX also invalidates the native module graph. */
    #watch(server: WatchedServer): void {
        this.#planWatch = new PlanWatch(
            server.watcher,
            sessionFileOf(this.#root(), this.#platform),
            this.#platform,
            (file) =>
                Object.values(server.environments).some(
                    ({ moduleGraph }) =>
                        [
                            ...(moduleGraph.getModulesByFile(
                                moduleGraphFileOf(file, this.#platform)
                            ) ?? []),
                        ].length > 0
                )
        )
        if (server.config.server.hmr !== false) return
        for (const event of WATCHER_EVENTS)
            server.watcher.on(event, (file) => {
                // A failed start fails the requests that wait for it; the chain of events goes on.
                this.#watched = this.#watched
                    .then(() => this.#applyWatched(file, event, server))
                    .catch(() => {})
            })
    }

    async #applyWatched(
        file: string,
        kind: FileChange['kind'],
        server: WatchedServer
    ): Promise<void> {
        // No session yet: its first revision reads the file as it is.
        if (this.#ready === null) return
        if (this.#matcher !== null && !this.#planned(file)) return
        const session = await this.#ready
        if (
            session !== this.#started ||
            !this.#planned(file) ||
            this.#owned(session, file)
        )
            return
        const event = await this.#applyEvent({
            file: sessionFileOf(file, this.#platform),
            kind,
        })
        if (event === null) return
        for (const { moduleGraph } of Object.values(server.environments))
            for (const node of affectedModules(
                [],
                moduleGraph,
                event,
                this.#platform
            ))
                moduleGraph.invalidateModule(node)
    }

    /** A dependency of the active session or a rejected replacement. */
    #planned(file: string): boolean {
        return this.#matcher?.admits(file) ?? false
    }

    #follow(plan: TxWatchPlan): void {
        this.#matcher = new InputMatcher(plan, this.#platform)
        this.#planWatch?.follow(plan)
    }

    /** Whether `file` lies in the session's generated root: TX's own write (its types), never an edit. */
    #owned(session: HostSession, file: string): boolean {
        return sessionFileOf(file, this.#platform).startsWith(
            session.generatedRoot + this.#platform.sep
        )
    }

    #isBuild(): boolean {
        return this.#config?.command === 'build'
    }

    #root(): string {
        return this.#config?.root ?? process.cwd()
    }

    /** Opens lazily; a closed environment never starts another session. */
    #whenReady(): Promise<HostSession> {
        if (this.#ready) return this.#ready
        const pending = this.#open()
        this.#session = pending
        this.#ready = pending.then(async (session) => {
            if (this.#session !== pending) return session
            this.#routes = sessionRoutes(session)
            this.#started = session
            this.#observed.restart()
            await this.#apply(session, [])
            return session
        })
        return this.#ready
    }

    #open(): Promise<HostSession> {
        const root = sessionFileOf(this.#root(), this.#platform)
        return this.#start({
            ...liveSessionOptions(root, this.#options, this.#platform),
            ...(this.#observed.onStage === undefined
                ? {}
                : { onStage: this.#observed.onStage }),
        })
    }

    /** One ordered mutation queue for both watcher modes; a config never goes to the old immutable session. */
    #applyEvent(change: FileChange): Promise<AppliedEvent | null> {
        const event = this.#eventQueue.then(async () => {
            const session = this.#started
            if (session === null) return null
            const before = session.current
            const after =
                change.file === session.config.file ||
                this.#replacement !== null
                    ? await this.#replace(session, change)
                    : await this.#apply(session, [change])
            return after === null || after === before ? null : { before, after }
        })
        this.#eventQueue = event.catch(() => {})
        return event
    }

    async #replace(
        previous: HostSession,
        change: FileChange
    ): Promise<HostSessionRevision | null> {
        const mutation = this.#observed.begin([change.file])
        const result = await buildSuccessor(() => this.#open())
        if (previous !== this.#started) {
            if (result.status === 'committed') await result.session.dispose()
            return null
        }
        if (result.status === 'failed') {
            this.#replacement = result.plan
            this.#failure = result.error
            mutation.failed(result.error, previous.current, result.refused)
            this.#report(previous, result.error)
            const active = previous.watchPlan()
            this.#follow({
                files: [...new Set([...active.files, ...result.plan.files])],
                contexts: [...active.contexts, ...result.plan.contexts],
            })
            return previous.current
        }
        const { session, revision, routes } = result
        this.#routes = routes
        this.#started = session
        this.#session = Promise.resolve(session)
        this.#ready = this.#session
        this.#replacement = null
        this.#failure = null
        this.#followed = revision
        this.#follow(session.watchPlan())
        mutation.committed(revision)
        this.#afterCommit(session)
        await previous.dispose()
        return revision
    }

    /** Applies events; a failure is kept and reported, and the committed revision stays. Then the plan is watched. */
    async #apply(
        session: HostSession,
        changes: readonly FileChange[]
    ): Promise<HostSessionRevision | null> {
        if (session !== this.#started) return null
        try {
            return await this.#applyNow(session, changes)
        } finally {
            // A failed apply's plan can name what would resolve it (a linked package's missing index), so it is followed too.
            if (
                session === this.#started &&
                (session.current !== this.#followed || this.#failure !== null)
            ) {
                this.#followed = session.current
                this.#follow(session.watchPlan())
            }
        }
    }

    async #applyNow(
        session: HostSession,
        changes: readonly FileChange[]
    ): Promise<HostSessionRevision | null> {
        const mutation = this.#observed.begin(changes.map(({ file }) => file))
        const rejected = session.rejected
        try {
            const revision = await session.apply(changes)
            if (session !== this.#started) return null
            this.#failure = null
            mutation.committed(revision)
            this.#afterCommit(session)
        } catch (error) {
            // A closed session's work fails because Vite closed it: nothing to keep or report.
            if (session !== this.#started) return session.current
            this.#failure = error
            mutation.failed(
                error,
                session.current,
                session.rejected === rejected ? null : session.rejected
            )
            if (!this.#isBuild()) this.#report(session, error)
        }
        return session.current
    }

    #afterCommit(session: HostSession): void {
        if (this.#isBuild()) return
        session
            .afterCommit(
                this.#observed.observing
                    ? {
                          warm: true,
                          typed: () => {
                              if (session === this.#started)
                                  this.#observed.typesWritten(session.current)
                          },
                      }
                    : { warm: true }
            )
            .catch((error: unknown) => this.#report(session, error))
    }

    /** Logs a failure of the current session; a closed one's failures follow from its closing. */
    #report(session: HostSession, error: unknown): void {
        if (session !== this.#started) return
        this.#config?.logger.error(
            formatDiagnostics(error, this.#root(), '[tailwind-x] '),
            { timestamp: true }
        )
    }

    #asError(error: unknown): Error {
        return this.#presenter.present(error)
    }
}

const keyOf = (environment: object | undefined): object =>
    environment ?? NO_ENVIRONMENT
