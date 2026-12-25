import { TxError } from '@tailwind-x/model'
import { HostRequestError, TailwindHostError } from '@tailwind-x/tailwind'

/** A host failure as the diagnostic it reports (architecture §9: TX1402, TX1404, TX1405, TX1406, TX0001). */
export function asDiagnosticError(error: unknown): unknown {
    if (!(error instanceof TailwindHostError)) return error
    const place =
        error instanceof HostRequestError ? error.failure.place : undefined
    return new TxError(error.code, error.message, {
        details: { host: error.name },
        ...(place === undefined
            ? {}
            : {
                  location: {
                      file: place.file,
                      line: place.line ?? 1,
                      column: place.column ?? 1,
                  },
                  ...(place.line === null
                      ? { suggestedResolution: fixAt(place) }
                      : {}),
              }),
    })
}

/** The fix of a stylesheet error Tailwind names no line for. */
function fixAt(place: { readonly file: string; readonly exact: boolean }) {
    return place.exact
        ? `Fix the error in ${place.file}; Tailwind names no line for it.`
        : `Fix the error in ${place.file} or a stylesheet it imports; Tailwind names no file for it.`
}

/** Whether a host answered that it holds no loaded state: it respawned since the state loaded (a read file changed, a crash). */
export function isNotLoaded(error: unknown): boolean {
    return (
        error instanceof HostRequestError &&
        error.failure.reason === 'not-loaded'
    )
}
