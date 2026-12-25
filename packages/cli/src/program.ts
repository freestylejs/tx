import { Session, type SessionOptions } from '@tailwind-x/session'
import { Command, CommanderError } from 'commander'
import { BuildCommand } from './commands/build.ts'
import { CheckCommand } from './commands/check.ts'
import { DoctorCommand } from './commands/doctor.ts'
import { ExplainCommand } from './commands/explain.ts'
import { InitCommand } from './commands/init/init_command.ts'
import {
    InspectCommand,
    InspectThemeCommand,
    InspectTokenCommand,
} from './commands/inspect.ts'
import { PackageCommand } from './commands/package.ts'
import { PrepareCommand } from './commands/prepare.ts'
import type { CliIo } from './io.ts'
import { LinkedPackageTarget } from './package/linked_target.ts'
import { PrecompiledTarget } from './package/precompiled/precompiled_target.ts'
import { Terminal } from './report/tui/terminal.ts'

/** What every command is given. */
export interface CliContext {
    readonly version: string
    readonly io: CliIo
    /** The working directory; default the process's. */
    readonly cwd?: string
    readonly env?: Readonly<Record<string, string | undefined>>
    /** Whether stdout is a terminal (the default report format). */
    readonly isTTY?: boolean
    /**
     * Calls `stop` on an interrupt (`tx check --watch`: Ctrl-C) and returns the release of that hook; default SIGINT and
     * SIGTERM. Tests inject their own.
     */
    readonly onInterrupt?: (stop: () => void) => () => void
    /** Starts a session; tests inject their own. */
    readonly startSession: (options: SessionOptions) => Promise<Session>
    /**
     * The terminal the TUI draws on; default one per run. `run()` resolves only once every frame drawn on it is
     * on screen, so a caller that exits at once loses nothing.
     */
    readonly terminal?: Terminal
}

/** Sets the exit code of the running command. */
export type CliExit = (code: number) => void

/** One `tx` command: it registers itself on the program (open for new commands, closed for change). */
export interface CliCommand {
    register(program: Command, context: CliContext, exit: CliExit): void
}

/** `tx version`: the installed tailwind-x version. */
export class VersionCommand implements CliCommand {
    register(program: Command, context: CliContext): void {
        program
            .command('version')
            .description('Print the installed tailwind-x version')
            .action(() => {
                context.io.stdout(`${context.version}\n`)
            })
    }
}

/** The commands `tx` ships. */
export const DEFAULT_COMMANDS: readonly CliCommand[] = [
    new VersionCommand(),
    new InitCommand(),
    new PrepareCommand(),
    new BuildCommand(),
    new CheckCommand(),
    new DoctorCommand(),
    new InspectCommand(),
    new InspectTokenCommand(),
    new InspectThemeCommand(),
    new ExplainCommand(),
    new PackageCommand([new LinkedPackageTarget(), new PrecompiledTarget()]),
]

/** The `tx` program: parses arguments, runs one command, and returns its exit code. */
export class CliProgram {
    readonly #context: CliContext
    readonly #commands: readonly CliCommand[]

    constructor(
        context: CliContext,
        commands: readonly CliCommand[] = DEFAULT_COMMANDS
    ) {
        this.#context = context
        this.#commands = commands
    }

    #build(exit: CliExit, context: CliContext): Command {
        const program = new Command('tx')
            .description(
                'tailwind-x: a residual static compiler for your own Tailwind classes'
            )
            .version(context.version)
            // `tx --version` is the version; `tx package --version 1.0.0` is the package's (program options come first).
            .enablePositionalOptions()
            .exitOverride()
            .configureOutput({
                writeOut: (text) => context.io.stdout(text),
                writeErr: (text) => context.io.stderr(text),
            })
        for (const command of this.#commands)
            command.register(program, context, exit)
        return program
    }

    /**
     * Runs `tx` with the arguments after the executable; resolves to the exit
     * code: the command's own, 0 for help and version, 2 for a usage error
     * (the CLI reference).
     */
    async run(args: readonly string[]): Promise<number> {
        let code = 0
        const terminal = this.#context.terminal ?? new Terminal()
        try {
            await this.#build(
                (value) => {
                    code = value
                },
                { ...this.#context, terminal }
            ).parseAsync([...args], { from: 'user' })
            return code
        } catch (error) {
            if (error instanceof CommanderError)
                return error.exitCode === 0 ? 0 : 2
            throw error
        } finally {
            await terminal.settled().catch(() => undefined)
        }
    }
}

/** Runs `tx`; the session factory defaults to the real session. */
export function runCli(
    args: readonly string[],
    context: Omit<CliContext, 'startSession'> &
        Partial<Pick<CliContext, 'startSession'>>
): Promise<number> {
    return new CliProgram({
        startSession: (options) => Session.start(options),
        ...context,
    }).run(args)
}
