import {
    asTxError,
    isBlocking,
    type TxDiagnostic,
    TxError,
} from '@tailwind-x/model'
import type { FileChange, Revision, Session } from '@tailwind-x/session'
import type { Command } from 'commander'
import type { CliCommand, CliContext, CliExit } from '../program.ts'
import { explainAnswers } from '../report/explain_report.ts'
import type { EntryReport, RunReport } from '../report/reporter.ts'
import { unmatchedIncludes } from './entry_selection.ts'
import {
    chosenFormat,
    entriesOf,
    exitCodeOf,
    type ProjectOptions,
    ProjectRun,
    projectOptions,
} from './project_run.ts'
import { collect } from './stage_lines.ts'
import { CheckWatch } from './watch/check_watch.ts'

export interface CheckOptions extends ProjectOptions {
    readonly explain: readonly string[]
    readonly watch?: boolean
}

/** One check's result: what the report prints. */
export interface CheckResult {
    readonly diagnostics: readonly TxDiagnostic[]
    readonly entries: readonly EntryReport[]
    readonly extra: Pick<RunReport, 'explain' | 'explainSkipped'>
}

/**
 * `tx check` (integrations guide, "CLI"): every selected entry built without writing CSS or the knowledge store
 * (`store: 'read-only'`), then the `.tx/` types rendered as `tx prepare` renders them, so a fresh clone is typed after
 * one check. It reports every mistake of every entry, by file, line and column. Exit 0 without errors, 1 with one, 2
 * for a refused command line. `--explain <class>` (repeatable) answers for each entry whether the class is in its CSS
 * and why; `--watch` checks again on every change.
 */
export class CheckCommand implements CliCommand {
    register(program: Command, context: CliContext, exit: CliExit): void {
        projectOptions(
            program
                .command('check')
                .description(
                    'Check every entry and write its .tx/ types; no build output and no cache'
                ),
            'check'
        )
            .option(
                '--explain <class>',
                "say whether the class is in each entry's CSS and why (repeatable)",
                collect,
                [] as string[]
            )
            .option('--watch', 'check again on every change, until Ctrl-C')
            .action(async (options: CheckOptions) => {
                const format = chosenFormat(options, context, exit)
                if (format === null) return
                if (options.watch) {
                    exit(await new CheckWatch(options, format, context).run())
                    return
                }
                const run = new ProjectRun('check', options, format, context)
                exit(await this.#run(run, options))
            })
    }

    async #run(run: ProjectRun, options: CheckOptions): Promise<number> {
        let session: Session | null = null
        try {
            session = await run.start(options.cache ? 'read-only' : 'bypass', {
                stages: true,
            })
            const result = await checked(session, options, undefined, {
                typesAhead: true,
            })
            run.printStages()
            run.report(
                result.diagnostics,
                result.entries,
                session.root,
                result.extra
            )
            return exitCodeOf(result.diagnostics)
        } catch (error) {
            if (!(error instanceof TxError)) throw error
            run.printStages()
            run.report(
                error.diagnostics,
                [],
                run.rootOf(session),
                skipped(options, error.diagnostics)
            )
            return 1
        } finally {
            await session?.dispose()
        }
    }
}

/**
 * One check cycle, initially or after file events. A type publication is separate from the CSS commit: its failure
 * is reported alongside the source diagnostics, without discarding a valid committed revision.
 */
export async function checked(
    session: Session,
    options: CheckOptions,
    changes?: readonly FileChange[],
    cycle: {
        /** A one-shot check: its build renders each entry's types layer while that state is loaded (`Session.build`). */
        readonly typesAhead?: boolean
    } = {}
): Promise<CheckResult> {
    const diagnostics: TxDiagnostic[] = []
    let revision: Revision | null = null
    const previousRejected = session.rejected
    try {
        diagnostics.push(...(await unmatchedIncludes(session, options.entry)))
        if (changes === undefined) {
            revision = await session.build({
                typesAhead: cycle.typesAhead === true,
            })
            if (!revision.diagnostics.some(isBlocking))
                await session.commit(revision)
        } else {
            revision = await session.apply(changes)
        }
    } catch (error) {
        diagnostics.push(...asTxError(error).diagnostics)
        if (changes !== undefined && session.rejected !== previousRejected)
            revision = session.rejected
        if (revision === null && changes !== undefined) {
            try {
                diagnostics.push(...(await session.diagnose()))
            } catch (diagnosis) {
                diagnostics.push(...asTxError(diagnosis).diagnostics)
            }
        }
    }

    if (revision !== null) {
        diagnostics.push(...revision.diagnostics)
        try {
            diagnostics.push(
                ...(await session.renderTypes(revision)).diagnostics
            )
        } catch (error) {
            diagnostics.push(...asTxError(error).diagnostics)
        }
    }

    let extra: CheckResult['extra'] = {}
    if (!diagnostics.some(isBlocking)) {
        try {
            extra = await explained(session, options)
        } catch (error) {
            diagnostics.push(...asTxError(error).diagnostics)
        }
    }
    if (diagnostics.some(isBlocking)) extra = skipped(options, diagnostics)
    const ids =
        options.entry.length > 0
            ? options.entry
            : Object.keys(session.config.config.entries)
    const entries: EntryReport[] = (
        revision === null
            ? ids.map((id): EntryReport => ({ id, status: 'ok' }))
            : entriesOf(revision)
    ).map((entry) => ({
        ...entry,
        status: diagnostics.some(
            (diagnostic) =>
                isBlocking(diagnostic) &&
                (diagnostic.entryId === undefined ||
                    diagnostic.entryId === entry.id)
        )
            ? 'error'
            : entry.status,
    }))
    return { diagnostics, entries, extra }
}

/** The answers of `--explain` from the committed revision; none when not asked. */
export async function explained(
    session: Session,
    options: CheckOptions
): Promise<CheckResult['extra']> {
    if (options.explain.length === 0) return {}
    const explanations = await session.explain(options.explain)
    return {
        explain: explainAnswers(options.explain, explanations, session.root),
    }
}

/** `explainSkipped` when `--explain` was asked of a check with errors: the entries that have them. */
export function skipped(
    options: CheckOptions,
    diagnostics: readonly TxDiagnostic[]
): CheckResult['extra'] {
    if (options.explain.length === 0) return {}
    const entries = new Set<string>()
    for (const diagnostic of diagnostics)
        if (isBlocking(diagnostic) && diagnostic.entryId)
            entries.add(diagnostic.entryId)
    return { explainSkipped: { entries: [...entries] } }
}
