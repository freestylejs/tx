import path from 'node:path'
import type { TxWatchPlan } from '@tailwind-x/session'

/** A PostCSS dependency message (postcss-loader and PostCSS runners turn them into their watcher's files). */
export type WatchMessage =
    | {
          readonly type: 'dependency'
          readonly plugin: 'tailwind-x'
          readonly file: string
      }
    | {
          readonly type: 'dir-dependency'
          readonly plugin: 'tailwind-x'
          readonly dir: string
          readonly glob: string
      }

/** A file id in the spelling a host's watcher keys on (backslashes on Windows). */
const nativePath = (file: string) =>
    path.sep === '/' ? file : path.resolve(file)

/**
 * The watch plan as PostCSS messages (integrations guide, "PostCSS"): each file a `dependency`, each context's include
 * glob a `dir-dependency` on the context's directory (the session plans a context at each glob's static base); each
 * once, in the plan's order.
 */
export function watchMessages(plan: TxWatchPlan): WatchMessage[] {
    const messages: WatchMessage[] = []
    for (const file of new Set(plan.files))
        messages.push({
            type: 'dependency',
            plugin: 'tailwind-x',
            file: nativePath(file),
        })
    const seen = new Set<string>()
    for (const context of plan.contexts)
        for (const pattern of context.include) {
            const glob = path
                .relative(
                    context.directory,
                    path.resolve(context.root, pattern)
                )
                .split(path.sep)
                .join('/')
            const key = `${context.directory}\u0000${glob}`
            if (seen.has(key)) continue
            seen.add(key)
            messages.push({
                type: 'dir-dependency',
                plugin: 'tailwind-x',
                dir: nativePath(context.directory),
                glob,
            })
        }
    return messages
}
