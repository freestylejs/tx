import type { TxDiagnostic } from '@tailwind-x/model'

/** What decides an entry's ownership of a file: every file its run read. */
interface OwningRevision {
    readonly entries: ReadonlyMap<
        string,
        { readonly inputs: ReadonlySet<string> }
    >
}

/**
 * The diagnostics of the entries that own one of `files` (session reference G, `diagnose()`), and those of no entry;
 * every diagnostic when `files` is absent. An entry owns a file when its run read it in one of `revisions`: the committed
 * revision for a changed or deleted file, the build of the disk for a created one, which no committed entry read yet.
 * Ownership is the build's own (its module graph and `@source`s), never a path pattern.
 */
export function ownedDiagnostics(
    diagnostics: readonly TxDiagnostic[],
    files: ReadonlySet<string> | undefined,
    revisions: readonly (OwningRevision | null)[]
): readonly TxDiagnostic[] {
    if (files === undefined) return diagnostics
    const owners = new Set<string>()
    for (const revision of revisions)
        for (const [id, entry] of revision?.entries ?? [])
            if ([...files].some((file) => entry.inputs.has(file)))
                owners.add(id)
    return diagnostics.filter(
        (diagnostic) =>
            diagnostic.entryId === undefined || owners.has(diagnostic.entryId)
    )
}
