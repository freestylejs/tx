import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
    hostFailureCode,
    type ProvidedPackage,
    type TxDiagnostic,
    TxError,
} from '@tailwind-x/model'
import {
    DEFAULT_CONFIG_FILE,
    GeneratedRoot,
    type Session,
    TsconfigInclusion,
} from '@tailwind-x/session'
import type { Command } from 'commander'
import type { CliCommand, CliContext, CliExit } from '../program.ts'
import { DoctorReport, type DoctorFindings } from '../report/doctor_report.ts'
import { interactive, Terminal } from '../report/tui/terminal.ts'
import { LivePanel } from '../report/tui/tui_reporter.ts'
import { chosenFormat } from './project_run.ts'
import { formatOption } from './format_option.ts'
import { ScriptOrder } from './init/script_order.ts'

interface DoctorOptions {
    readonly config: string
    readonly format?: string
}

/** A Tailwind or Oxide the host could not load, as its diagnostic (TX1402, TX1404, TX1405). */
function failureOf(provided: ProvidedPackage): TxDiagnostic[] {
    return provided.status === 'found'
        ? []
        : [
              {
                  code: hostFailureCode(provided.failure),
                  message: provided.failure.message,
              },
          ]
}

/**
 * `tx doctor`: the project's Tailwind and Oxide as the user-code host loads them for a build (the host
 * never sees `NODE_PATH`, so doctor and the bundler plugins agree on what they find), the config and its entries, the
 * TX0009 tsconfig inclusion, every supported host package with its installed version and status, and script-order
 * advice. Exit 0 when healthy; 1 on TX0001, TX1402, TX1404 or TX1405. It writes nothing.
 */
export class DoctorCommand implements CliCommand {
    register(program: Command, context: CliContext, exit: CliExit): void {
        program
            .command('doctor')
            .description(
                'Show the Tailwind, Oxide and host packages your builds load, the config, the tsconfig and script advice'
            )
            .option('--config <file>', 'the config file', DEFAULT_CONFIG_FILE)
            .addOption(formatOption())
            .action(async (options: DoctorOptions) => {
                const format = chosenFormat(options, context, exit)
                if (format === null) return
                const panel = interactive(context, format)
                    ? new LivePanel(
                          context.io,
                          context.terminal ?? new Terminal(),
                          'tx doctor'
                      )
                    : null
                const report = new DoctorReport(
                    await this.#findings(options, context, panel)
                )
                if (panel !== null) await panel.finish(report.lines())
                else if (format === 'json')
                    context.io.stdout(`${JSON.stringify(report.document())}\n`)
                else context.io.stdout(`${report.lines().join('\n')}\n`)
                exit(report.exitCode)
            })
    }

    async #findings(
        options: DoctorOptions,
        context: CliContext,
        panel: LivePanel | null
    ): Promise<DoctorFindings> {
        const cwd = context.cwd ?? process.cwd()
        const configFile = path.resolve(cwd, options.config)
        const base = {
            version: context.version,
            configFile,
            advice: new ScriptOrder().advice(
                await manifestScripts(path.dirname(configFile))
            ),
        }
        let session: Session | null = null
        try {
            session = await context.startSession({
                configFile,
                store: 'read-only',
                css: 'checked',
                ...(panel === null
                    ? {}
                    : { onStage: (timing) => panel.stage(timing) }),
            })
            const environment = await session.environment()
            const generated = new GeneratedRoot(
                session.root,
                session.config.config.typegen?.output ?? '.tx'
            )
            const tx0009 = await new TsconfigInclusion(session.root).check(
                path.join(generated.directory, 'env.d.ts')
            )
            return {
                ...base,
                root: session.root,
                entries: session.config.entries().map((spec) => spec.id),
                environment,
                diagnostics: [
                    ...failureOf(environment.tailwind),
                    ...failureOf(environment.oxide),
                    ...(tx0009 === null ? [] : [tx0009]),
                ],
            }
        } catch (error) {
            if (!(error instanceof TxError)) throw error
            return {
                ...base,
                root: session?.root ?? path.dirname(configFile),
                entries: [],
                environment: null,
                diagnostics: error.diagnostics,
            }
        } finally {
            await session?.dispose()
        }
    }
}

/** The manifest's scripts for the script-order advice; none when it is absent or unreadable. */
async function manifestScripts(root: string): Promise<unknown> {
    try {
        return (
            JSON.parse(
                await readFile(path.join(root, 'package.json'), 'utf8')
            ) as { scripts?: unknown } | null
        )?.scripts
    } catch {
        return undefined
    }
}
