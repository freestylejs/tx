/**
 * The project files a module's residual depends on: every project module it reaches through its resolved imports
 * (`links`, specifier → project file or `null`), itself excluded. A fold reads a producer's handle, and the producer's
 * own folds read further modules, so an edit anywhere on that path can change the residual.
 */
export function linkedFilesOf(
    file: string,
    links: ReadonlyMap<string, ReadonlyMap<string, string | null>>
): string[] {
    const reached = new Set<string>([file])
    const pending = [file]
    for (let next = pending.pop(); next !== undefined; next = pending.pop())
        for (const target of links.get(next)?.values() ?? [])
            if (target !== null && !reached.has(target)) {
                reached.add(target)
                pending.push(target)
            }
    reached.delete(file)
    return [...reached]
}
