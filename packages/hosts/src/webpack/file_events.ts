import type { FileChange } from '@tailwind-x/session'

/** What a file event needs to know about a path: whether it is a file now, and whether the committed revision read it. */
export interface PathProbe {
    isFile(file: string): boolean
    known(file: string): boolean
}

/**
 * Webpack's watch report as session file events (`compiler.modifiedFiles` and `removedFiles`, absolute paths). A
 * removed file the committed revision read is `unlink`; a modified file the committed revision read is `change`, any other file `add` (a new file
 * may enter an `include` pattern). A modified directory (a context dependency) is no file event: the files in it that
 * changed are reported themselves.
 */
export function fileEventsOf(
    modified: Iterable<string> | undefined,
    removed: Iterable<string> | undefined,
    probe: PathProbe
): FileChange[] {
    const events = new Map<string, FileChange>()
    // A path the revision never read (a resolution candidate that does not exist) is no event when it is missing.
    for (const file of removed ?? [])
        if (probe.known(file)) events.set(file, { file, kind: 'unlink' })
    for (const file of modified ?? []) {
        if (events.has(file) || !probe.isFile(file)) continue
        events.set(file, {
            file,
            kind: probe.known(file) ? 'change' : 'add',
        })
    }
    return [...events.values()]
}
