import { isBlocking, type TxDiagnostic } from '@tailwind-x/model'
import type { TxWatchPlan } from './api/contracts.ts'
import { entryTypesInput } from './api/revision_outputs.ts'
import { AttemptedInputs } from './pipeline/attempt_inputs.ts'
import type { EntryRevision, EntrySpec } from './pipeline/entry_revision.ts'
import { asDiagnosticError } from './pipeline/host_errors.ts'
import { type FileChange, RunLedger } from './pipeline/run_ledger.ts'
import { StageClock } from './pipeline/stage_clock.ts'
import type { CommittedReads } from './queries/committed_reads.ts'
import type { Revision } from './session_options.ts'
import type { SessionInput, SessionParts } from './session_parts.ts'

/**
 * The runs of a session's entries (architecture §8): which entries it builds, what each one's last run and attempt read, and
 * the build that runs them one after another. It neither queues nor commits; `Session` does both.
 */
export class EntryRuns {
    readonly #input: SessionInput
    readonly #parts: SessionParts
    /** Each entry's last run and the file events since (the edit grain, architecture §8). */
    readonly #ledger: RunLedger
    readonly #attempts: AttemptedInputs

    constructor(
        input: SessionInput,
        parts: SessionParts,
        reads: CommittedReads
    ) {
        this.#input = input
        this.#parts = parts
        this.#ledger = new RunLedger(reads)
        this.#attempts = new AttemptedInputs(parts.pipeline, reads)
    }

    /** The configured entries the session builds (`SessionOptions.entries`, default every one). */
    specs(): EntrySpec[] {
        const { config, options } = this.#input
        return config.entries(options.entries, options.sourceFiles)
    }

    /** A stage clock that reports each stage to `SessionOptions.onStage`. */
    clock(): StageClock {
        const { options } = this.#input
        return new StageClock(options.now, options.onStage)
    }

    /**
     * Runs every entry, or with `keep`, every entry but those whose last run no file event since concerns (`RunLedger`):
     * they keep that run's revision and run no stage.
     */
    async build(
        keep: boolean,
        remember: boolean,
        typesAhead: boolean
    ): Promise<Revision> {
        const parts = this.#parts
        // What a build renders ahead belongs to it and the render after it: nothing an earlier build kept carries over.
        parts.typesRun.forgetAhead()
        if (!keep) parts.pipeline.beginFullRun()
        const clock = this.clock()
        const entries = new Map<string, EntryRevision>()
        const diagnostics: TxDiagnostic[] = []
        try {
            for (const spec of this.specs()) {
                const kept =
                    keep && !this.#attempts.failed(spec.id)
                        ? this.#ledger.kept(spec.id)
                        : null
                const revision =
                    kept ?? (await this.#attempts.run(spec, clock, remember))
                if (remember) this.#ledger.ran(spec.id, revision)
                entries.set(spec.id, revision)
                diagnostics.push(...revision.diagnostics)
                // While the host holds the state this entry just ran under; a revision that cannot publish renders
                // nothing ahead.
                if (
                    typesAhead &&
                    kept === null &&
                    !diagnostics.some(isBlocking)
                )
                    await parts.typesRun.ahead(
                        spec,
                        entryTypesInput(revision),
                        clock
                    )
            }
        } catch (error) {
            parts.pipeline.reset()
            throw asDiagnosticError(error)
        }
        return { entries, diagnostics, ...clock.finish() }
    }

    /** Takes file events in before a build that keeps what they cannot concern. */
    observe(changes: readonly FileChange[]): void {
        this.#parts.graph.invalidate(changes)
        this.#parts.pipeline.invalidate(changes)
        this.#ledger.observe(changes)
    }

    /** The entry's revision when `changes` cannot concern it, else `null`; observes nothing (`RunLedger.keptWith`). */
    keptWith(
        entry: string,
        changes: readonly FileChange[]
    ): EntryRevision | null {
        return this.#ledger.keptWith(entry, changes)
    }

    /** These entries' revisions are committed: their attempts are no longer pending. */
    committed(entries: Revision['entries']): void {
        this.#attempts.committed(entries)
    }

    /** What to watch: configured, committed and latest attempted inputs (`AttemptedInputs.plan`). */
    watchPlan(committed: Revision | null): TxWatchPlan {
        return this.#attempts.plan(
            this.#input.root,
            this.#input.config.file,
            committed?.entries ?? new Map(),
            this.specs()
        )
    }
}
