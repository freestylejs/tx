import { existsSync } from 'node:fs'
import path from 'node:path'
import {
    InputMatcher,
    type FileChange,
    type Session,
} from '@tailwind-x/session'
import type { CliContext } from '../../program.ts'
import { FileWatchers, type WatchTargets } from './file_watchers.ts'

/** Changes this close together are one cycle. */
const BATCH_MS = 50

/** What a watch command runs in the shared loop: each session's first cycle, what it watches, each later cycle. */
export interface WatchSubject {
    /** The config file, absolute: a change to it restarts the session. */
    readonly configFile: string
    /** Starts a session and runs its first cycle (reporting it); `null` when no session started. */
    start(): Promise<Session | null>
    /** What to watch while `session` (or none) is the loop's. */
    targets(session: Session | null): WatchTargets
    /** One cycle after a batch: the changes in path order, each kind as the disk shows it now. */
    cycle(session: Session, changes: readonly FileChange[]): Promise<void>
}

/**
 * The watch loop of `tx check --watch` and `tx package --watch` (integrations guide, "Checking on every change"): one
 * session kept between edits; each batch of changes to what the subject watches is one cycle; a config change
 * restarts the session; Ctrl-C (SIGINT, SIGTERM) ends the loop with exit 0.
 */
export class WatchLoop {
    readonly #subject: WatchSubject
    readonly #context: CliContext
    readonly #pending = new Set<string>()
    #wake: (() => void) | null = null
    #timer: ReturnType<typeof setTimeout> | null = null
    #stopped = false

    constructor(subject: WatchSubject, context: CliContext) {
        this.#subject = subject
        this.#context = context
    }

    async run(): Promise<number> {
        const stop = () => {
            this.#stopped = true
            this.#wake?.()
        }
        const release = this.#context.onInterrupt
            ? this.#context.onInterrupt(stop)
            : interruptOnSignals(stop)
        const watchers = new FileWatchers((file) => this.#enqueue(file))
        try {
            await this.#session(watchers)
        } finally {
            watchers.close()
            release()
        }
        return 0
    }

    /** The active commit and a separate attempted configuration. Only a successful candidate replaces the active one. */
    async #session(watchers: FileWatchers): Promise<void> {
        let active: Session | null = null
        let candidate = await this.#subject.start()
        let replacing = true
        try {
            for (;;) {
                if (replacing && candidate?.current) {
                    await active?.dispose()
                    active = candidate
                    candidate = null
                    replacing = false
                }
                const activeTargets = this.#subject.targets(active)
                const candidateTargets = replacing
                    ? this.#subject.targets(candidate)
                    : activeTargets
                const targets = replacing
                    ? {
                          files: [
                              ...new Set([
                                  ...activeTargets.files,
                                  ...candidateTargets.files,
                              ]),
                          ],
                          contexts: [
                              ...activeTargets.contexts,
                              ...candidateTargets.contexts,
                          ],
                      }
                    : activeTargets
                watchers.update(targets)
                const batch = await this.#nextBatch()
                if (batch === null) return
                if (batch.includes(this.#subject.configFile)) {
                    await candidate?.dispose()
                    candidate = await this.#subject.start()
                    replacing = true
                    continue
                }
                const session = replacing ? candidate : active
                if (session === null) continue
                const known = new Set(candidateTargets.files)
                const matcher = new InputMatcher(candidateTargets)
                const relevant = batch.filter((file) => matcher.admits(file))
                if (relevant.length > 0)
                    await this.#subject.cycle(
                        session,
                        relevant.map((file) => changeOf(file, known))
                    )
            }
        } finally {
            await candidate?.dispose()
            await active?.dispose()
        }
    }

    #enqueue(file: string): void {
        this.#pending.add(path.resolve(file))
        if (this.#timer) clearTimeout(this.#timer)
        this.#timer = setTimeout(() => {
            this.#timer = null
            this.#wake?.()
        }, BATCH_MS)
    }

    /** The next batch of changed files, or `null` once stopped. */
    #nextBatch(): Promise<readonly string[] | null> {
        return new Promise((resolve) => {
            const take = () => {
                this.#wake = null
                if (this.#stopped) return resolve(null)
                const batch = [...this.#pending].sort()
                this.#pending.clear()
                resolve(batch)
            }
            if (
                this.#stopped ||
                (this.#pending.size > 0 && this.#timer === null)
            )
                take()
            else this.#wake = take
        })
    }
}

/**
 * What a project watch watches: the session's plan; while nothing is committed, also the CSS entries and include
 * globs; before any session, the config alone.
 */
export function sessionTargets(
    session: Session | null,
    configFile: string
): WatchTargets {
    if (session === null) return { files: [configFile], contexts: [] }
    return session.watchPlan()
}

const changeOf = (file: string, known: ReadonlySet<string>): FileChange => ({
    file,
    kind: !existsSync(file) ? 'unlink' : known.has(file) ? 'change' : 'add',
})

/** SIGINT and SIGTERM call `stop`; returns the release of both handlers. */
function interruptOnSignals(stop: () => void): () => void {
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    return () => {
        process.off('SIGINT', stop)
        process.off('SIGTERM', stop)
    }
}
