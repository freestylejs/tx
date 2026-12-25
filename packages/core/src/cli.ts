/** `@tailwind-x/core/cli`: runs `tx` in process (`runCli`, its IO streams and exit types). */
import {
    type CliIo,
    processIo,
    runCli as runInternalCli,
} from '@tailwind-x/cli'

export type { CliExit, CliIo } from '@tailwind-x/cli'
export { processIo }

/** Options for running `tx` in process via `runCli`. */
export interface TxCliOptions {
    readonly version: string
    readonly io: CliIo
    /** The working directory; default the process's. */
    readonly cwd?: string
    readonly env?: Readonly<Record<string, string | undefined>>
    /** Whether stdout is a terminal (the default report format). */
    readonly isTTY?: boolean
    /**
     * Calls `stop` on an interrupt (`tx check --watch`: Ctrl-C) and returns the release of that hook; default SIGINT and
     * SIGTERM.
     */
    readonly onInterrupt?: (stop: () => void) => () => void
}

/** Runs `tx` with the arguments after the executable and resolves to its exit code. */
export function runCli(
    args: readonly string[],
    options: TxCliOptions
): Promise<number> {
    return runInternalCli(args, options)
}
