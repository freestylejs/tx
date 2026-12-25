import type { HotUpdateOptions } from 'vite'
import { moduleGraphFileOf, type PlatformPath } from '../requests.ts'
import type { HostSessionRevision } from '../session_port.ts'

export type ModuleNode = NonNullable<HotUpdateOptions['modules'][number]>

export interface ModuleGraphView {
    getModulesByFile(file: string): Iterable<ModuleNode> | undefined
}

/** A successful file event, including a replacement of the configured session. */
export interface AppliedEvent {
    readonly before: HostSessionRevision | null
    readonly after: HostSessionRevision
}

export function committedText(
    revision: HostSessionRevision | null,
    file: string
): string | undefined {
    for (const entry of revision?.entries.values() ?? []) {
        const text = entry.texts.get(file)
        if (text !== undefined) return text
    }
    return undefined
}

/** Include removed routes and modules: the old host graph must stop serving them too. */
export function affectedModules(
    changed: readonly ModuleNode[],
    graph: ModuleGraphView,
    { before: previous, after: revision }: AppliedEvent,
    platform: PlatformPath
): ModuleNode[] {
    const found = new Set<ModuleNode>(changed)
    const add = (file: string) => {
        for (const node of graph.getModulesByFile(
            moduleGraphFileOf(file, platform)
        ) ?? [])
            found.add(node)
    }
    for (const [id, entry] of previous?.entries ?? []) {
        const after = revision.entries.get(id)
        if (!after || entry.spec.css !== after.spec.css) add(entry.spec.css)
        for (const file of entry.program.files.keys())
            if (!after?.program.files.has(file)) add(file)
    }
    for (const [id, entry] of revision.entries) {
        add(entry.spec.css)
        const before = previous?.entries.get(id)
        for (const [file, program] of entry.program.files) {
            const old = before?.program.files.get(file)
            if (
                !old ||
                old.runtime.join() !== program.runtime.join() ||
                JSON.stringify(old.edits) !== JSON.stringify(program.edits)
            )
                add(file)
        }
    }
    return [...found]
}
