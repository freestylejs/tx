import path from 'node:path'
import { isBlocking, type TxDiagnostic } from '@tailwind-x/model'
import {
    DEFAULT_CONFIG_FILE,
    type Revision,
    type Session,
    type StageTiming,
    type StoreMode,
} from '@tailwind-x/session'
import type { Command } from 'commander'
import type { CliContext, CliExit } from '../program.ts'
import {
    type EntryReport,
    type ReportCommand,
    type Reporter,
    reporterFor,
    type ReportFormat,
    type RunReport,
} from '../report/reporter.ts'
import { interactive, Terminal } from '../report/tui/terminal.ts'
import { TuiReporter } from '../report/tui/tui_reporter.ts'
import { formatOption, resolveFormat } from './format_option.ts'
import { collect, printStages } from './stage_lines.ts'

/** The options every project command takes (`check`, `build`, `prepare`, `package`). */
export interface ProjectOptions {
    readonly config: string
    readonly entry: readonly string[]
    readonly cache: boolean
    readonly verbose?: boolean
    readonly format?: string
}

/** Adds the shared options; `verb` names what `--entry` limits ("build only this entry"). */
export function projectOptions(command: Command, verb: string): Command {
    return command
        .option('--config <file>', 'the config file', DEFAULT_CONFIG_FILE)
        .option(
            '--entry <id>',
            `${verb} only this entry (repeatable)`,
            collect,
            [] as string[]
        )
        .option('--no-cache', 'neither read nor write the knowledge store')
        .option('--verbose', 'print each stage and its time on stderr')
        .addOption(formatOption())
}

/** The format the options and environment choose, or `null` after refusing them on stderr (exit 2). */
export function chosenFormat(
    options: { readonly format?: string },
    context: CliContext,
    exit: CliExit
): ReportFormat | null {
    const format = resolveFormat(options.format, context)
    if (typeof format === 'string') return format
    context.io.stderr(`${format.error}\n`)
    exit(2)
    return null
}

/** One run of a project command: its config file, its clock and its report. */
export class ProjectRun {
    readonly configFile: string
    readonly #command: ReportCommand
    readonly #options: ProjectOptions
    readonly #format: ReportFormat
    readonly #context: CliContext
    /** The TUI on a terminal with `pretty`, else the format's text reporter. */
    readonly #reporter: Reporter
    /** The TUI, which also shows each stage live as the session closes it. */
    readonly #tui: TuiReporter | null
    readonly #started = performance.now()
    /** `--verbose` of a one-shot run: every stage the session closes, from its start (`start(store, { stages })`). */
    #stages: StageTiming[] | null = null

    constructor(
        command: ReportCommand,
        options: ProjectOptions,
        format: ReportFormat,
        context: CliContext
    ) {
        this.#command = command
        this.#options = options
        this.#format = format
        this.#context = context
        this.#tui = interactive(context, format)
            ? new TuiReporter(
                  context.io,
                  context.terminal ?? new Terminal(),
                  command
              )
            : null
        this.#reporter = this.#tui ?? reporterFor(format, context.io)
        this.configFile = path.resolve(
            context.cwd ?? process.cwd(),
            options.config
        )
    }

    get format(): ReportFormat {
        return this.#format
    }

    /**
     * Starts the session over the selected entries (an unknown `--entry` is the session's TX0001, with the nearest).
     * `stages`: a one-shot run under `--verbose` keeps every stage the session closes, for `printStages`.
     */
    async start(
        store: StoreMode,
        options: { readonly stages?: boolean } = {}
    ): Promise<Session> {
        const entries = this.#options.entry
        if (options.stages === true && this.#options.verbose === true)
            this.#stages = []
        const stages = this.#stages
        const tui = this.#tui
        return this.#context.startSession({
            configFile: this.configFile,
            ...(entries.length > 0 ? { entries } : {}),
            store,
            css: this.#command === 'check' ? 'checked' : 'written',
            ...(tui === null && stages === null
                ? {}
                : {
                      onStage: (timing) => {
                          stages?.push(timing)
                          tui?.stage(timing)
                      },
                  }),
        })
    }

    /**
     * `--verbose` of a one-shot run: one stderr line per stage the session ran (its start, each entry's stages, the
     * types and the commit), then the run's wall time so far (I15: the stages sum to at most it).
     */
    printStages(): void {
        if (this.#stages === null) return
        printStages(
            { stages: this.#stages, wallMs: performance.now() - this.#started },
            this.#context
        )
    }

    /** The project root to report against when no session started. */
    rootOf(session: Session | null): string {
        return session?.root ?? path.dirname(this.configFile)
    }

    report(
        diagnostics: readonly TxDiagnostic[],
        entries: readonly EntryReport[],
        root: string,
        extra: Pick<
            RunReport,
            'cycle' | 'explain' | 'explainSkipped' | 'packaged'
        > = {}
    ): void {
        this.#reporter.report({
            command: this.#command,
            version: this.#context.version,
            root,
            elapsedMs: performance.now() - this.#started,
            scope: {
                entries: this.#options.entry,
                all: this.#options.entry.length === 0,
            },
            entries,
            diagnostics,
            fallbackFile: this.configFile,
            ...extra,
        })
    }
}

/** Each built entry's report line: its status and the classes its CSS was built for. */
export function entriesOf(revision: Revision): EntryReport[] {
    return [...revision.entries.values()].map((entry) => ({
        id: entry.spec.id,
        status: entry.diagnostics.some(isBlocking) ? 'error' : 'ok',
        candidates: entry.candidates.length,
    }))
}

/** 1 when a diagnostic stops the run, else 0 (warnings do not fail it). */
export const exitCodeOf = (diagnostics: readonly TxDiagnostic[]): number =>
    diagnostics.some(isBlocking) ? 1 : 0
