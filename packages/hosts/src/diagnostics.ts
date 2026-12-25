import { TxError } from '@tailwind-x/model'

/**
 * Every host prints a failure with the session API's formatter (`formatDiagnostics`): each diagnostic, where it
 * is, its code frame, and how to resolve it. There is one implementation.
 */
export { formatDiagnostics } from '@tailwind-x/session'

/** The first located diagnostic, for an overlay or a bundler error's position. */
export function locationOf(
    error: unknown
): { file: string; line: number; column: number } | undefined {
    if (!(error instanceof TxError)) return undefined
    return error.diagnostics.find((diagnostic) => diagnostic.location)?.location
}
