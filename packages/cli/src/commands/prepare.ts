import { TxError } from '@tailwind-x/model'
import type { Session } from '@tailwind-x/session'
import type { Command } from 'commander'
import type { CliCommand, CliContext, CliExit } from '../program.ts'
import {
    chosenFormat,
    exitCodeOf,
    type ProjectOptions,
    ProjectRun,
    projectOptions,
} from './project_run.ts'
import { printStages } from './stage_lines.ts'

/**
 * `tx prepare` (architecture §3.2): the knowledge prefix of the pipeline for each
 * selected entry, then its `.tx/` types, committed atomically. It writes only
 * the generated root (`typegen.output`). Exit 0 when the types are written, 1
 * when diagnostics stopped it, 2 for a usage error.
 */
export class PrepareCommand implements CliCommand {
    register(program: Command, context: CliContext, exit: CliExit): void {
        projectOptions(
            program
                .command('prepare')
                .description(
                    'Write the .tx/ types of each entry from your own Tailwind, for the editor and tsc'
                ),
            'prepare'
        ).action(async (options: ProjectOptions) => {
            const format = chosenFormat(options, context, exit)
            if (format === null) return
            exit(
                await this.#run(
                    new ProjectRun('prepare', options, format, context),
                    options,
                    context
                )
            )
        })
    }

    async #run(
        run: ProjectRun,
        options: ProjectOptions,
        context: CliContext
    ): Promise<number> {
        let session: Session | null = null
        try {
            session = await run.start(options.cache ? 'read-write' : 'bypass')
            const prepared = await session.prepare()
            if (options.verbose) printStages(prepared, context)
            run.report(
                prepared.diagnostics,
                prepared.entries.map((id) => ({ id, status: 'ok' })),
                session.root
            )
            return exitCodeOf(prepared.diagnostics)
        } catch (error) {
            if (!(error instanceof TxError)) throw error
            run.report(error.diagnostics, [], run.rootOf(session))
            return 1
        } finally {
            await session?.dispose()
        }
    }
}
