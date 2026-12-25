import { TxError } from '@tailwind-x/model'
import {
    DEFAULT_CONFIG_FILE,
    OutputTransaction,
    type Session,
} from '@tailwind-x/session'
import type { Command } from 'commander'
import { PackageCycle } from '../package/package_cycle.ts'
import type { PublicationTransaction } from '../package/package_publication.ts'
import type { PackageFlags } from '../package/package_request.ts'
import type { PackageTarget } from '../package/package_target.ts'
import type { CliCommand, CliContext, CliExit } from '../program.ts'
import { formatOption } from './format_option.ts'
import {
    chosenFormat,
    entriesOf,
    exitCodeOf,
    ProjectRun,
} from './project_run.ts'
import { collect } from './stage_lines.ts'
import { PackageWatch } from './watch/package_watch.ts'

export interface PackageOptions extends PackageFlags {
    readonly config: string
    readonly verbose?: boolean
    readonly format?: string
    readonly watch?: boolean
}

/**
 * `tx package` (architecture §13): one committing build of the selected entries, as `tx build` runs it, then
 * every target the config's `package` names (`linked`, `precompiled`) packaged from that one revision and published
 * through one output transaction. Exit 0 when it published (warnings do not fail it), 1 when a diagnostic stopped it
 * or a post-commit error was reported, 2 for a usage error. `--watch` packages again on every change (`PackageWatch`).
 */
export class PackageCommand implements CliCommand {
    readonly #cycle: PackageCycle

    constructor(
        targets: readonly PackageTarget[],
        transactionOf: (root: string) => PublicationTransaction = (root) =>
            new OutputTransaction(root)
    ) {
        this.#cycle = new PackageCycle(targets, transactionOf)
    }

    register(program: Command, context: CliContext, exit: CliExit): void {
        program
            .command('package')
            .description(
                "Package entries for every target the config's package names: linked (TX apps), precompiled CSS and JS (apps without TX)"
            )
            .option(
                '--entry <id>',
                'package only this entry (repeatable)',
                collect,
                [] as string[]
            )
            .option(
                '--name <name>',
                "the package name (default package.json's)"
            )
            .option(
                '--version <version>',
                "the package version (default package.json's)"
            )
            .option('--config <file>', 'the config file', DEFAULT_CONFIG_FILE)
            .option('--watch', 'package again on every change, until Ctrl-C')
            .option('--verbose', 'print each stage and its time on stderr')
            .addOption(formatOption())
            .action(async (options: PackageOptions) => {
                const format = chosenFormat(options, context, exit)
                if (format === null) return
                if (options.watch) {
                    exit(
                        await new PackageWatch(
                            this.#cycle,
                            options,
                            format,
                            context
                        ).run()
                    )
                    return
                }
                const run = new ProjectRun(
                    'package',
                    { ...options, cache: true },
                    format,
                    context
                )
                exit(await this.#run(run, options))
            })
    }

    /**
     * Targets, identity, out-dirs and owned subtrees first (nothing is written when one is refused), then build,
     * commit, package and publish.
     */
    async #run(run: ProjectRun, options: PackageOptions): Promise<number> {
        let session: Session | null = null
        try {
            session = await run.start('read-write', { stages: true })
            const active = session
            // The cycle publishes this revision's types next: each entry's layer is rendered while its state is loaded.
            const { revision, outcome } = await this.#cycle.run(
                active,
                options,
                () => active.build({ typesAhead: true })
            )
            const entries = entriesOf(revision)
            run.printStages()
            if (!outcome.published) {
                run.report(outcome.diagnostics, entries, session.root)
                return 1
            }
            run.report(outcome.diagnostics, entries, session.root, {
                packaged: outcome.packaged,
            })
            return exitCodeOf(outcome.diagnostics)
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
