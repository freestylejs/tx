import type { TxDiagnostic } from '@tailwind-x/model'
import { type Session, SourceFiles } from '@tailwind-x/session'

/**
 * TX0010 (a warning): each `include` pattern of a selected entry that matches no file, matched as the session matches
 * sources (`SourceFiles`, the entry's `exclude` applied).
 */
export async function unmatchedIncludes(
    session: Session,
    requested: readonly string[]
): Promise<TxDiagnostic[]> {
    const files = new SourceFiles(session.root)
    const out: TxDiagnostic[] = []
    for (const spec of session.config.entries(
        requested.length > 0 ? requested : undefined
    ))
        for (const pattern of spec.sources) {
            const matched = await files.match(
                [pattern],
                spec.exclude,
                `entries.${spec.id}`
            )
            if (matched.length === 0)
                out.push({
                    code: 'TX0010',
                    message: `include ${pattern} of entry ${spec.id} matches no file`,
                    entryId: spec.id,
                    suggestedResolution:
                        'Fix the pattern in tx.config.ts so it matches your source files, or remove it.',
                })
        }
    return out
}
