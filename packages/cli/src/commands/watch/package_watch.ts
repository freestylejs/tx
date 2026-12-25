import path from 'node:path'
import { asTxError, type TxDiagnostic } from '@tailwind-x/model'
import type { FileChange, Session } from '@tailwind-x/session'
import type { PackageCycle } from '../../package/package_cycle.ts'
import type { CliContext } from '../../program.ts'
import type { ReportFormat } from '../../report/reporter.ts'
import type { PackageOptions } from '../package.ts'
import { entriesOf, ProjectRun } from '../project_run.ts'
import type { WatchTargets } from './file_watchers.ts'
import { sessionTargets, WatchLoop, type WatchSubject } from './watch_loop.ts'

/**
 * `tx package --watch` (integrations guide, "Publish a library"): the shared watch loop over one session; its first
 * cycle is the one-shot `tx package`, and each batch after it is staged and published by the same lifecycle
 * (`PackageCycle`), so the bytes after an edit are a fresh `tx package`'s. Each cycle reads the package
 * identity again (`package.json`, which the loop watches) and repeats the out-dir checks; it prints one report, in the
 * line layout (each packaged entry, then the cycle's summary) or as one JSON document. A config change restarts the
 * session; Ctrl-C ends it with exit 0.
 */
export class PackageWatch implements WatchSubject {
    readonly configFile: string
    readonly #cycle: PackageCycle
    readonly #options: PackageOptions
    readonly #format: ReportFormat
    readonly #context: CliContext
    /** File events not yet covered by a successful CSS-and-types publication, per session. */
    readonly #pending = new WeakMap<Session, Map<string, FileChange>>()
    #cycles = 0

    constructor(
        cycle: PackageCycle,
        options: PackageOptions,
        format: ReportFormat,
        context: CliContext
    ) {
        this.#cycle = cycle
        this.#options = options
        // A cycle is a record to read top to bottom: pretty keeps the line layout.
        this.#format = format === 'json' ? 'json' : 'line'
        this.#context = context
        this.configFile = this.#run().configFile
    }

    run(): Promise<number> {
        return new WatchLoop(this, this.#context).run()
    }

    async start(): Promise<Session | null> {
        let session: Session | null = null
        const run = this.#run()
        try {
            session = await run.start('read-write')
            await this.#publish(run, session, new Map())
        } catch (error) {
            this.#report(run, session, asTxError(error).diagnostics)
        }
        return session
    }

    /** The project's watch, and its `package.json`: the identity every cycle packages under. */
    targets(session: Session | null): WatchTargets {
        const targets = sessionTargets(session, this.configFile)
        return session === null
            ? targets
            : { ...targets, files: [...targets.files, this.#manifest(session)] }
    }

    async cycle(session: Session, changes: readonly FileChange[]) {
        const run = this.#run()
        try {
            let pending = this.#pending.get(session)
            if (pending === undefined) {
                pending = new Map()
                this.#pending.set(session, pending)
            }
            // An identity-only edit can reuse a commit only when no source edits remain unpublished.
            const planned = new Set<string>(session.watchPlan().files)
            const manifest = this.#manifest(session)
            for (const change of changes) {
                if (change.file === manifest && !planned.has(manifest)) continue
                // Keep a structural event until the next successful build: it invalidates resolution and discovery.
                if (change.kind !== 'change' || !pending.has(change.file))
                    pending.set(change.file, change)
            }
            await this.#publish(run, session, pending)
        } catch (error) {
            this.#report(run, session, asTxError(error).diagnostics)
        }
    }

    async #publish(
        run: ProjectRun,
        session: Session,
        pending: Map<string, FileChange>
    ): Promise<void> {
        const { revision, outcome } = await this.#cycle.run(
            session,
            this.#options,
            () =>
                pending.size > 0
                    ? session.stage([...pending.values()])
                    : session.current === null
                      ? session.build()
                      : Promise.resolve(session.current)
        )
        // Packaging may fail after a successful build. That build still owns the committed revision.
        if (session.current === revision) pending.clear()
        this.#cycles += 1
        run.report(outcome.diagnostics, entriesOf(revision), session.root, {
            cycle: this.#cycles,
            packaged: outcome.packaged,
        })
    }

    #manifest(session: Session): string {
        return path.join(session.root, 'package.json')
    }

    #run(): ProjectRun {
        return new ProjectRun(
            'package',
            { ...this.#options, cache: true },
            this.#format,
            this.#context
        )
    }

    /** A cycle that wrote nothing: its diagnostics. */
    #report(
        run: ProjectRun,
        session: Session | null,
        diagnostics: readonly TxDiagnostic[]
    ) {
        this.#cycles += 1
        run.report(diagnostics, [], run.rootOf(session), {
            cycle: this.#cycles,
        })
    }
}
