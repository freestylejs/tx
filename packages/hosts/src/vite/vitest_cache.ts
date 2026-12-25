import type { Plugin } from 'vite'
import type { PlatformPath } from '../requests.ts'
import { sourceFileOf, stylesheetRequestFileOf } from './routing.ts'

const NODE_MODULES_PATH = /(?:^|[\\/])node_modules(?:[\\/]|$)/u

/** Minimal revision slice `vitestCacheKey` inspects. */
export interface VitestCacheRevision {
    readonly entries: ReadonlyMap<
        string,
        { readonly texts: ReadonlyMap<string, string> }
    >
}

/** Minimal session slice `vitestCacheKey` reads. */
export interface VitestCacheSession {
    readonly current: VitestCacheRevision | null
    readonly rejected: VitestCacheRevision | null
}

export type VitestCacheKeyCallback = (context: {
    readonly id: string
}) => string | false | undefined

/** Vitest’s plugin context as `configureVitest` passes it (absent on plain Vite and older Vitest). */
export interface VitestCacheContext {
    readonly defineCacheKeyGenerator?: (
        callback: VitestCacheKeyCallback
    ) => void
    readonly experimental_defineCacheKeyGenerator?: (
        callback: VitestCacheKeyCallback
    ) => void
}

export type VitestAwarePlugin = Plugin & {
    configureVitest?: (context: VitestCacheContext) => void
}

/** Registers `callback` on whichever documented Vitest cache-key hook `context` offers. */
export function registerVitestCacheKey(
    context: VitestCacheContext,
    callback: VitestCacheKeyCallback
): void {
    const register =
        context.defineCacheKeyGenerator ??
        context.experimental_defineCacheKeyGenerator
    register?.(callback)
}

/**
 * Vitest’s `fsModuleCache` keys a module on its own source alone, while TX’s transform and entry CSS depend on
 * cross-file session inputs (imported style/theme modules, entry CSS, Tailwind state). Returning `false` disables
 * persistent caching for every module TX compiles or serves as entry CSS (and for project source files before the
 * session commits), leaving unrelated and `node_modules` modules cacheable.
 */
export function vitestCacheKey(
    id: string,
    platform: PlatformPath,
    session: VitestCacheSession | null,
    entryOfCssFile: (file: string) => string | null
): false | undefined {
    const cssFile = stylesheetRequestFileOf(id)
    if (cssFile !== null && entryOfCssFile(cssFile) !== null) return false
    const file = sourceFileOf(id, platform)
    if (file === null) return undefined
    const revision = session?.current ?? session?.rejected ?? null
    if (revision !== null) {
        for (const entry of revision.entries.values()) {
            if (entry.texts.has(file)) return false
        }
        return undefined
    }
    return NODE_MODULES_PATH.test(file) ? undefined : false
}
