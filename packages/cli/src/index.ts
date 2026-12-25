export { BuildCommand } from './commands/build.ts'
export { CheckCommand } from './commands/check.ts'
export { ExplainCommand } from './commands/explain.ts'
export { formatOption, resolveFormat } from './commands/format_option.ts'
export { PackageCommand } from './commands/package.ts'
export { LinkedPackageTarget } from './package/linked_target.ts'
export { PrepareCommand } from './commands/prepare.ts'
export { PrecompiledTarget } from './package/precompiled/precompiled_target.ts'
export type {
    PackagedEntry,
    PackageTarget,
    PackagingRun,
    TargetResult,
} from './package/package_target.ts'
export { type CliIo, processIo } from './io.ts'
export {
    type CliCommand,
    type CliContext,
    type CliExit,
    CliProgram,
    DEFAULT_COMMANDS,
    runCli,
    VersionCommand,
} from './program.ts'
export {
    type ClassExplanation,
    type ExplainAnswer,
    type ExplainReason,
} from './report/explain_report.ts'
export {
    JsonReporter,
    LineReporter,
    PrettyReporter,
    REPORT_FORMATS,
    type ReportCommand,
    type Reporter,
    reportDocument,
    reporterFor,
    type ReportFormat,
    type RunReport,
} from './report/reporter.ts'
