/**
 * The JS/TS pre-loader of `@tailwind-x/core/webpack` (integrations guide, "Webpack"): a module TX compiles becomes its
 * committed residual. The plugin supplies the revision's native value dependencies. It imports nothing: webpack
 * loads it with its own loader, apart from the plugin, and it
 * reaches the plugin's session through the process-wide bridge registry (`loader_bridge.ts`).
 */

interface Bridge {
    source(
        file: string,
        code: string
    ): Promise<{
        readonly code: string
        readonly map: object | null
    } | null>
}

interface SourceLoaderContext {
    readonly resourcePath: string
    getOptions(): { readonly bridge: string }
    async(): (error: Error | null, code?: string, map?: unknown) => void
}

function sourceLoader(
    this: SourceLoaderContext,
    code: string,
    map: unknown
): void {
    const done = this.async()
    const bridges = (
        globalThis as unknown as Record<symbol, Map<string, Bridge> | undefined>
    )[Symbol.for('tailwind-x.webpack.bridges')]
    const bridge = bridges?.get(this.getOptions().bridge)
    if (bridge === undefined) {
        done(
            new Error(
                'tailwind-x: the webpack loader ran without TailwindXWebpackPlugin'
            )
        )
        return
    }
    bridge.source(this.resourcePath, code).then(
        (result) => {
            if (result === null) {
                done(null, code, map)
                return
            }
            done(null, result.code, result.map ?? map)
        },
        (error: unknown) =>
            done(error instanceof Error ? error : new Error(String(error)))
    )
}

// Webpack calls a loader with its context as `this`.
export default sourceLoader
