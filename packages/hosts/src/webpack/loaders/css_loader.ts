/**
 * The configured-CSS pre-loader of `@tailwind-x/core/webpack` (integrations guide, "Webpack"): an entry's CSS file, which the
 * application imports itself, is replaced by the entry's committed CSS; a linked library's precompiled CSS by its
 * authored companion or nothing; any other stylesheet passes through. The plugin supplies native value dependencies
 * for entry CSS. The rest of the host's CSS chain (`css-loader`, `style-loader`,
 * extraction) emits and applies it. It imports nothing and reaches the plugin's session through the process-wide bridge
 * registry (`loader_bridge.ts`).
 */

interface Bridge {
    stylesheet(file: string): Promise<{
        readonly css: string
    } | null>
    library(
        file: string,
        code: string
    ): Promise<{
        readonly css: string
        readonly dependencies: readonly string[]
    } | null>
}

interface CssLoaderContext {
    readonly resourcePath: string
    getOptions(): { readonly bridge: string }
    async(): (error: Error | null, code?: string, map?: unknown) => void
    addDependency(file: string): void
}

function cssLoader(this: CssLoaderContext, code: string, map: unknown): void {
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
    const resource = this.resourcePath
    // One rejection path for both stages: a library refusal (TX1602) fails this module instead of leaving it pending.
    bridge
        .stylesheet(resource)
        .then(async (stylesheet) => {
            if (stylesheet === null) {
                const library = await bridge.library(resource, code)
                if (library === null) done(null, code, map)
                else {
                    for (const dependency of library.dependencies)
                        this.addDependency(dependency)
                    done(null, library.css)
                }
                return
            }
            done(null, stylesheet.css)
        })
        .catch((error: unknown) =>
            done(error instanceof Error ? error : new Error(String(error)))
        )
}

// Webpack calls a loader with its context as `this`.
export default cssLoader
