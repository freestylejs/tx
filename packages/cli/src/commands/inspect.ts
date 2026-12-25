import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PackageReader, type TxDiagnostic, TxError } from '@tailwind-x/model'
import {
    DEFAULT_CONFIG_FILE,
    type Inspection,
    type Session,
} from '@tailwind-x/session'
import { type Command, Option } from 'commander'
import type { CliCommand, CliContext, CliExit } from '../program.ts'
import { portableDiagnostic } from '../report/doctor_report.ts'
import { type InspectAnswer, InspectReport } from '../report/inspect_report.ts'
import type { ReportFormat } from '../report/reporter.ts'
import { interactive, Terminal } from '../report/tui/terminal.ts'
import { LivePanel } from '../report/tui/tui_reporter.ts'
import { diagnosticLines } from './init/init_report.ts'
import { chosenFormat } from './project_run.ts'
import { formatOption } from './format_option.ts'

interface InspectOptions {
    readonly config: string
    readonly entry?: string
    readonly mode?: string
    readonly format?: string
}

/** What a lookup answers, over the project root it is reported against. */
interface Answered {
    readonly answer: InspectAnswer
    readonly root: string
}

/**
 * One run of an inspect command: it starts a read-only session when the lookup needs the project (one
 * uncommitted build: nothing is committed and the store is only read), prints the answer in the chosen format, and
 * reports a failed lookup (TX0001 with the nearest style id, TX1259, TX1261, TX1601) as diagnostics with exit 1.
 */
class InspectRun {
    readonly #context: CliContext
    readonly #options: InspectOptions
    readonly #format: ReportFormat
    readonly #command: string
    readonly #panel: LivePanel | null
    readonly #configFile: string

    constructor(
        context: CliContext,
        options: InspectOptions,
        format: ReportFormat,
        command: string
    ) {
        this.#context = context
        this.#options = options
        this.#format = format
        this.#command = command
        this.#panel = interactive(context, format)
            ? new LivePanel(
                  context.io,
                  context.terminal ?? new Terminal(),
                  `tx ${command}`
              )
            : null
        this.#configFile = path.resolve(
            context.cwd ?? process.cwd(),
            options.config
        )
    }

    get cwd(): string {
        return this.#context.cwd ?? process.cwd()
    }

    /** Runs `lookup` over an inspection of the project. */
    async overProject(
        lookup: (
            inspection: Inspection,
            entries: readonly string[]
        ) => InspectAnswer
    ): Promise<number> {
        let session: Session | null = null
        try {
            session = await this.#context.startSession({
                configFile: this.#configFile,
                store: 'read-only',
                css: 'checked',
                ...(this.#options.entry === undefined
                    ? {}
                    : { entries: [this.#options.entry] }),
                ...(this.#panel === null
                    ? {}
                    : { onStage: (timing) => this.#panel?.stage(timing) }),
            })
            const inspection = await session.inspection()
            const entries = session.config
                .entries(
                    this.#options.entry === undefined
                        ? undefined
                        : [this.#options.entry]
                )
                .map((spec) => spec.id)
            return await this.print({
                answer: lookup(inspection, entries),
                root: session.root,
            })
        } catch (error) {
            return this.#failed(
                error,
                session?.root ?? path.dirname(this.#configFile)
            )
        } finally {
            await session?.dispose()
        }
    }

    /** Runs a lookup that needs no project (a `.txm` index); a diagnostic without a place is reported at `file`. */
    async alone(
        lookup: () => Promise<InspectAnswer>,
        file: string
    ): Promise<number> {
        try {
            return await this.print({ answer: await lookup(), root: this.cwd })
        } catch (error) {
            return this.#failed(error, this.cwd, file)
        }
    }

    async print({ answer, root }: Answered): Promise<number> {
        const report = new InspectReport(answer, root, this.#context.version)
        if (this.#panel !== null) await this.#panel.finish(report.lines())
        else if (this.#format === 'json')
            this.#context.io.stdout(`${JSON.stringify(report.document())}\n`)
        else this.#context.io.stdout(`${report.lines().join('\n')}\n`)
        return 0
    }

    async #failed(
        error: unknown,
        root: string,
        fallbackFile: string = this.#configFile
    ): Promise<number> {
        if (!(error instanceof TxError)) throw error
        const diagnostics: readonly TxDiagnostic[] = error.diagnostics
        const summary = `tx: ${diagnostics.length} error${diagnostics.length === 1 ? '' : 's'}, 0 warnings`
        const lines = [
            ...diagnostics.flatMap((diagnostic) =>
                diagnosticLines(root, diagnostic, fallbackFile)
            ),
            summary,
        ]
        if (this.#panel !== null) await this.#panel.finish(lines)
        else if (this.#format === 'json')
            this.#context.io.stdout(
                `${JSON.stringify({
                    format: 1,
                    tool: 'tailwind-x',
                    version: this.#context.version,
                    command: this.#command,
                    ok: false,
                    diagnostics: diagnostics.map((diagnostic) =>
                        portableDiagnostic(root, fallbackFile, diagnostic)
                    ),
                })}\n`
            )
        else this.#context.io.stdout(`${lines.join('\n')}\n`)
        return 1
    }
}

/** The answer of every entry that has `query`; the first entry's error when none has it. */
function everyEntry<T>(
    entries: readonly string[],
    lookup: (entryId: string) => T
): T[] {
    const found: T[] = []
    let first: unknown = null
    for (const entryId of entries) {
        try {
            found.push(lookup(entryId))
        } catch (error) {
            if (!(error instanceof TxError)) throw error
            first ??= error
        }
    }
    if (found.length === 0 && first !== null) throw first
    return found
}

/** A linked package index read and validated as a consumer reads it (`model`'s `PackageReader`; TX1601, TX1602). */
async function packageIndex(file: string): Promise<InspectAnswer> {
    let text: string
    try {
        text = await readFile(file, 'utf8')
    } catch (error) {
        throw new TxError(
            'TX0001',
            `cannot read ${path.basename(file)}: ${(error as NodeJS.ErrnoException).code ?? String(error)}`,
            { location: { file, line: 1, column: 1 } }
        )
    }
    return {
        kind: 'package',
        file,
        index: new PackageReader().index(text, file),
    }
}

const projectOptions = (command: Command, entry: boolean): Command => {
    command
        .option('--config <file>', 'the config file', DEFAULT_CONFIG_FILE)
        .addOption(formatOption())
    return entry
        ? command.option(
              '--entry <id>',
              'look only in this entry (default every entry)'
          )
        : command
}

/** `tx inspect <id|file.txm>`: the classes a style was lowered to, or a linked package index. */
export class InspectCommand implements CliCommand {
    register(program: Command, context: CliContext, exit: CliExit): void {
        projectOptions(
            program
                .command('inspect')
                .description(
                    'Show a compiled style and its writes (project:<module>#<const>[.<member>]), or a linked package index (.txm)'
                )
                .argument(
                    '<target>',
                    'a style id, or a .txm package index file'
                ),
            false
        ).action(async (target: string, options: InspectOptions) => {
            const format = chosenFormat(options, context, exit)
            if (format === null) return
            const run = new InspectRun(context, options, format, 'inspect')
            exit(
                target.endsWith('.txm')
                    ? await run.alone(
                          () => packageIndex(path.resolve(run.cwd, target)),
                          path.resolve(run.cwd, target)
                      )
                    : await run.overProject((inspection) => ({
                          kind: 'style',
                          style: inspection.style(target),
                      }))
            )
        })
    }
}

/** `tx inspect-token <group.path>`: the token's theme variable, contract and exposure. */
export class InspectTokenCommand implements CliCommand {
    register(program: Command, context: CliContext, exit: CliExit): void {
        projectOptions(
            program
                .command('inspect-token')
                .description(
                    'Show a token: its variable, Token Contract and resolved light/dark theme values'
                )
                .argument(
                    '<token>',
                    'the token, <group>.<path> (color.surface)'
                ),
            true
        ).action(async (query: string, options: InspectOptions) => {
            const format = chosenFormat(options, context, exit)
            if (format === null) return
            exit(
                await new InspectRun(
                    context,
                    options,
                    format,
                    'inspect-token'
                ).overProject((inspection, entries) => ({
                    kind: 'token',
                    tokens: everyEntry(entries, (entryId) =>
                        inspection.token(entryId, query)
                    ),
                }))
            )
        })
    }
}

/** `tx inspect-theme <name> [--mode light|dark|system]`: a Theme Family's values in one mode. */
export class InspectThemeCommand implements CliCommand {
    register(program: Command, context: CliContext, exit: CliExit): void {
        projectOptions(
            program
                .command('inspect-theme')
                .description("Show a Theme Family's token values in one mode")
                .argument('<name>', "the family's const name or id")
                .addOption(
                    new Option(
                        '--mode <mode>',
                        'light, dark or system'
                    ).default('system')
                ),
            true
        ).action(async (query: string, options: InspectOptions) => {
            const format = chosenFormat(options, context, exit)
            if (format === null) return
            exit(
                await new InspectRun(
                    context,
                    options,
                    format,
                    'inspect-theme'
                ).overProject((inspection, entries) => ({
                    kind: 'theme',
                    themes: everyEntry(entries, (entryId) =>
                        inspection.theme(
                            entryId,
                            query,
                            options.mode ?? 'system'
                        )
                    ),
                }))
            )
        })
    }
}
