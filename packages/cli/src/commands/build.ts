import { TxError } from '@tailwind-x/model'
import type { Session } from '@tailwind-x/session'
import type { Command } from 'commander'
import type { CliCommand, CliContext, CliExit } from '../program.ts'
import { unmatchedIncludes } from './entry_selection.ts'
import {
    chosenFormat,
    entriesOf,
    exitCodeOf,
    type ProjectOptions,
    ProjectRun,
    projectOptions,
} from './project_run.ts'

/**
 * `tx build` (architecture §3.2): one pipeline over the project as it is on disk,
 * then one atomic commit of every selected entry's CSS and its `.tx/` types
 * (`Session.publish`, §8, §9 D6). Exit 0 when it committed, 1 when
 * diagnostics or a failed write stopped it (nothing is written), 2 for a
 * usage error.
 */
export class BuildCommand implements CliCommand {
    register(program: Command, context: CliContext, exit: CliExit): void {
        projectOptions(
            program
                .command('build')
                .description(
                    "Build each entry's CSS from your own Tailwind and write it atomically"
                ),
            'build'
        ).action(async (options: ProjectOptions) => {
            const format = chosenFormat(options, context, exit)
            if (format === null) return
            exit(
                await this.#run(
                    new ProjectRun('build', options, format, context),
                    options
                )
            )
        })
    }

    async #run(run: ProjectRun, options: ProjectOptions): Promise<number> {
        let session: Session | null = null
        try {
            session = await run.start(options.cache ? 'read-write' : 'bypass', {
                stages: true,
            })
            const unmatched = await unmatchedIncludes(session, options.entry)
            // `publish` renders this revision's types next: each entry's layer is rendered while its state is loaded.
            const revision = await session.build({ typesAhead: true })
            const diagnostics = [...unmatched, ...revision.diagnostics]
            try {
                const types = await session.publish(revision)
                diagnostics.push(...types.diagnostics)
            } catch (error) {
                if (!(error instanceof TxError)) throw error
                const failed = [...unmatched, ...error.diagnostics]
                run.printStages()
                run.report(failed, entriesOf(revision), session.root)
                return 1
            }
            run.printStages()
            run.report(diagnostics, entriesOf(revision), session.root)
            return exitCodeOf(diagnostics)
        } catch (error) {
            if (!(error instanceof TxError)) throw error
            run.printStages()
            run.report(error.diagnostics, [], run.rootOf(session))
            return 1
        } finally {
            await session?.dispose()
        }
    }
}
