import { asTxError } from '@tailwind-x/model'
import type { FileChange, Session } from '@tailwind-x/session'
import type { CliContext } from '../../program.ts'
import type { ReportFormat } from '../../report/reporter.ts'
import {
    type CheckOptions,
    type CheckResult,
    checked,
    skipped,
} from '../check.ts'
import { ProjectRun } from '../project_run.ts'
import type { WatchTargets } from './file_watchers.ts'
import { sessionTargets, WatchLoop, type WatchSubject } from './watch_loop.ts'

/**
 * `tx check --watch` (integrations guide, "Checking on every change"): one session, kept between edits; each batch of
 * changes is one cycle, and each cycle prints the project's whole current state (every diagnostic it has now, or ok),
 * in the line layout or as one JSON document. It watches the session's watch plan (every input of every entry, the
 * config, each entry's include globs and `@source` roots), plus the CSS entries and include globs while no revision is
 * committed. A config change restarts the session; Ctrl-C (SIGINT, SIGTERM) ends it with exit 0 (`WatchLoop`).
 */
export class CheckWatch implements WatchSubject {
    readonly configFile: string
    readonly #options: CheckOptions
    readonly #format: ReportFormat
    readonly #context: CliContext
    #cycles = 0

    constructor(
        options: CheckOptions,
        format: ReportFormat,
        context: CliContext
    ) {
        this.#options = options
        // A cycle is a record to read top to bottom: pretty keeps the line layout.
        this.#format = format === 'json' ? 'json' : 'line'
        this.#context = context
        this.configFile = this.#run().configFile
    }

    run(): Promise<number> {
        return new WatchLoop(this, this.#context).run()
    }

    /** A session's first cycle: a build of the project as it is, checked. */
    async start(): Promise<Session | null> {
        let session: Session | null = null
        const run = this.#run()
        try {
            session = await run.start(
                this.#options.cache ? 'read-only' : 'bypass'
            )
            const result = await checked(session, this.#options)
            this.#report(run, session, result)
        } catch (error) {
            this.#report(run, session, failed(error, this.#options))
        }
        return session
    }

    targets(session: Session | null): WatchTargets {
        return sessionTargets(session, this.configFile)
    }

    /** A cycle after a batch: the changes applied and committed, or the whole current state when they fail. */
    async cycle(session: Session, changes: readonly FileChange[]) {
        const run = this.#run()
        this.#report(
            run,
            session,
            await checked(session, this.#options, changes)
        )
    }

    #run(): ProjectRun {
        return new ProjectRun(
            'check',
            this.#options,
            this.#format,
            this.#context
        )
    }

    #report(run: ProjectRun, session: Session | null, result: CheckResult) {
        this.#cycles += 1
        run.report(result.diagnostics, result.entries, run.rootOf(session), {
            ...result.extra,
            cycle: this.#cycles,
        })
    }
}

/** A cycle that failed before a report: its diagnostics (a failure that is no TX error is TX0001). */
function failed(error: unknown, options: CheckOptions): CheckResult {
    const diagnostics = asTxError(error).diagnostics
    return { diagnostics, entries: [], extra: skipped(options, diagnostics) }
}
