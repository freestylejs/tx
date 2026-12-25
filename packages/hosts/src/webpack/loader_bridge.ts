/**
 * How webpack's loaders reach the plugin's session. Loaders are loaded by webpack's own module loader, not the
 * plugin's, so they share no module instance with it; both find the bridge by id in a process-wide registry keyed by a
 * registered symbol. The loaders keep their own copy of the key (they import nothing).
 */
export const BRIDGE_REGISTRY = 'tailwind-x.webpack.bridges'

/** A module's committed residual for webpack: its code and V3 map. */
export interface LoadedSource {
    readonly code: string
    readonly map: object | null
}

/** An entry's committed CSS. */
export interface LoadedStylesheet {
    readonly css: string
}

/** A linked library's precompiled CSS, replaced: its authored companion's CSS, or `''`. */
export interface LoadedLibraryCss {
    readonly css: string
    /** The companion it read: an edit of it rebuilds the stylesheet module. */
    readonly dependencies: readonly string[]
}

export interface LoaderBridge {
    /** The residual of a module TX compiles, or `null` to pass its bytes through. */
    source(file: string, code: string): Promise<LoadedSource | null>
    /** An entry CSS file's committed CSS, or `null` for any other stylesheet. */
    stylesheet(file: string): Promise<LoadedStylesheet | null>
    /** Any other stylesheet: its replacement when it is a linked library's precompiled CSS, or `null` to keep it. */
    library(file: string, code: string): Promise<LoadedLibraryCss | null>
}

function registry(): Map<string, LoaderBridge> {
    const key = Symbol.for(BRIDGE_REGISTRY)
    const holder = globalThis as unknown as Record<
        symbol,
        Map<string, LoaderBridge>
    >
    holder[key] ??= new Map()
    return holder[key]
}

/** Registers a bridge; returns the function that removes it. */
export function registerBridge(id: string, bridge: LoaderBridge): () => void {
    registry().set(id, bridge)
    return () => registry().delete(id)
}
