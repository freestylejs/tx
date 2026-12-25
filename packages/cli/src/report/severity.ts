import { isBlocking, type TxDiagnostic } from '@tailwind-x/model'

/**
 * TX0010 (an include that matches no file) is a warning the CLI raises itself (integrations guide, "Why is (or isn't)
 * my class in the CSS?"): it never fails a run.
 */
const CLI_WARNINGS: ReadonlySet<string> = new Set(['TX0010'])

/** Whether a diagnostic fails the run (exit 1, `ok: false`); every other one is a warning. */
export const isError = (diagnostic: TxDiagnostic): boolean =>
    isBlocking(diagnostic) && !CLI_WARNINGS.has(diagnostic.code)
