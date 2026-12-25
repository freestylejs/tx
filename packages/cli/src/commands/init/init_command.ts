import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { TsconfigEditor } from '@tailwind-x/session'
import type { Command } from 'commander'
import type { CliCommand, CliContext, CliExit } from '../../program.ts'
import { interactive, Terminal } from '../../report/tui/terminal.ts'
import { TuiInitReporter } from '../../report/tui/tui_reporter.ts'
import { resolveFormat } from '../format_option.ts'
import {
    DEFAULT_INIT_ANSWERS,
    DefaultAnswers,
    type InitPrompter,
} from './init_answers.ts'
import {
    type InitPreparationOutcome,
    InitPreparation,
} from './init_preparation.ts'
import {
    diagnosticLines,
    type InitOutcome,
    type InitReporter,
    InitTextReporter,
} from './init_report.ts'
import { ProjectFiles } from './project_files.ts'
import { PostinstallScript } from './project_script.ts'
import { ClackPrompter } from './prompts.ts'
import { InitScaffold, type Scaffold } from './scaffold.ts'
import { ScriptOrder } from './script_order.ts'

/** How a run of `tx init` talks to the developer: the questions and the report (the TUI provides both on a terminal). */
export interface InitInterface {
    readonly prompter: InitPrompter
    readonly reporter: InitReporter
}

/** The parts `tx init` is made of; tests replace them. */
export interface InitParts {
    readonly files: ProjectFiles
    readonly interfaceFor: (context: CliContext) => InitInterface
}

/** Off a terminal: every default, and the text report. */
export const TEXT_INIT_PARTS: InitParts = {
    files: new ProjectFiles(),
    interfaceFor: (context) => ({
        prompter: new DefaultAnswers(),
        reporter: new InitTextReporter(context.io),
    }),
}

/**
 * On a terminal whose format resolves to `pretty`: the three questions (clack, loaded on the first one) and
 * the init panel; anywhere else the text parts.
 */
export const DEFAULT_INIT_PARTS: InitParts = {
    files: TEXT_INIT_PARTS.files,
    interfaceFor: (context) =>
        interactive(context, formatOf(context))
            ? {
                  prompter: new ClackPrompter(),
                  reporter: new TuiInitReporter(
                      context.io,
                      context.terminal ?? new Terminal()
                  ),
              }
            : TEXT_INIT_PARTS.interfaceFor(context),
}

/** The format `TX_FORMAT` and the terminal choose (init takes no `--format`); an invalid `TX_FORMAT` is plain text. */
function formatOf(context: CliContext) {
    const format = resolveFormat(undefined, context)
    return typeof format === 'string' ? format : 'line'
}

/** The last next step, by what the preparation did. */
const PREPARED_STEP =
    'Your editor and tsc read the types in .tx/. Dev, build and `tx check` regenerate them; `tx prepare` refreshes them on demand.'
const UNPREPARED_STEP =
    'Fix the error above, then run `tx prepare` to generate the types in .tx/ that your editor and tsc read.'

/**
 * `tx init` (getting-started, "Initialize"): scaffolds a project in the working directory and prepares its types best
 * effort. It refuses an existing `tx.config.ts` (TX0001, exit 1) and a cancelled question (exit 1), both before
 * writing anything. Once the scaffold is written it stays and init exits 0: a failed preparation, a `package.json` it
 * cannot or may not write and a build script that runs `tsc` first are reported as next steps and advice
 *. It installs nothing and edits no build script or bundler config.
 */
export class InitCommand implements CliCommand {
    readonly #parts: InitParts

    constructor(parts: InitParts = DEFAULT_INIT_PARTS) {
        this.#parts = parts
    }

    register(program: Command, context: CliContext, exit: CliExit): void {
        program
            .command('init')
            .description(
                'Scaffold tx.config.ts, the CSS entry, .gitignore and the tsconfig include, then prepare the types'
            )
            .action(async () => {
                exit(await this.#run(context))
            })
    }

    async #run(context: CliContext): Promise<number> {
        const root = context.cwd ?? process.cwd()
        const { prompter, reporter } = this.#parts.interfaceFor(context)
        const files = this.#parts.files
        const scaffold = new InitScaffold(
            files,
            (directory) => new TsconfigEditor(directory)
        )
        const configFile = scaffold.configFile(root)
        // Refused (TX0001) or failed while writing (a file system error): reported, exit 1.
        const refused = (error: unknown) =>
            reporter
                .stopped(
                    error instanceof TxError
                        ? error.diagnostics.flatMap((diagnostic) =>
                              diagnosticLines(root, diagnostic, configFile)
                          )
                        : [
                              `tx init: error: ${error instanceof Error ? error.message : String(error)}`,
                          ]
                )
                .then(() => 1)
        await reporter.start()
        let written: Scaffold
        try {
            await scaffold.assertAbsent(root)
            const answers = await prompter.answers(DEFAULT_INIT_ANSWERS)
            if (answers === null) {
                await reporter.stopped([
                    'tx init cancelled; nothing was written',
                ])
                return 1
            }
            written = await scaffold.write(root, answers)
        } catch (error) {
            return refused(error)
        }
        const preparation = await new InitPreparation(
            context.startSession
        ).prepare(written.configFile)
        const script = await new PostinstallScript(files).add(root)
        const outcome: InitOutcome = {
            root,
            filesCreated: written.filesCreated,
            filesUpdated: [
                ...written.filesUpdated,
                ...(script.kind === 'written' ? ['package.json'] : []),
            ],
            preparation: {
                status: preparation.status,
                lines: this.#preparationLines(root, written, preparation),
            },
            nextSteps: [
                ...written.nextSteps,
                preparation.status === 'prepared'
                    ? PREPARED_STEP
                    : UNPREPARED_STEP,
            ],
            advice: [
                ...(script.kind === 'advice' ? [script.advice] : []),
                ...new ScriptOrder().advice(await this.#scripts(root)),
            ],
        }
        await reporter.done(outcome)
        return 0
    }

    /** The preparation's lines; TX0009 is left out when the next steps already name the tsconfig line it would. */
    #preparationLines(
        root: string,
        written: Scaffold,
        preparation: InitPreparationOutcome
    ): readonly string[] {
        const lines = preparation.diagnostics
            .filter(
                (diagnostic) =>
                    !(diagnostic.code === 'TX0009' && written.envFileAdvised)
            )
            .flatMap((diagnostic) =>
                diagnosticLines(root, diagnostic, written.configFile)
            )
        return preparation.status === 'failed' && preparation.message !== null
            ? [
                  ...lines,
                  `${path.basename(written.configFile)}: error: ${preparation.message.replace(/\r?\n/gu, '\\n')}`,
              ]
            : lines
    }

    /** The manifest's scripts for the script-order advice; none when it is absent or unreadable. */
    async #scripts(root: string): Promise<unknown> {
        const source = await this.#parts.files
            .read(path.join(root, 'package.json'))
            .catch(() => null)
        if (source === null) return undefined
        try {
            return (JSON.parse(source) as { scripts?: unknown } | null)?.scripts
        } catch {
            return undefined
        }
    }
}
