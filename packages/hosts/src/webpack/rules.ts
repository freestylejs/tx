import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { RuleSetRule } from 'webpack'

/** A loader of this package, next to this module: `.ts` in the workspace, `.js` in the published bundle. */
function loaderPath(name: string): string {
    const here = fileURLToPath(import.meta.url)
    return fileURLToPath(
        new URL(`./loaders/${name}${path.extname(here)}`, import.meta.url)
    )
}

/**
 * The two pre-loaders of one host (integrations guide, "Webpack"). A request with a query (`?raw`, `?url`) belongs to
 * the host's own loader chain: TX owns only a module's own source request. Each loader decides itself whether the file
 * is TX's (a compiled module, an entry's CSS file) and passes any other through.
 */
export function txRules(
    bridge: string,
    isEntryCss: (file: string) => boolean
): RuleSetRule[] {
    return [
        {
            test: (file: string) =>
                !isEntryCss(file) && /\.[cm]?[jt]sx?$/u.test(file),
            resourceQuery: /^$/u,
            exclude: /[\\/]node_modules[\\/]/u,
            enforce: 'pre',
            use: [{ loader: loaderPath('source_loader'), options: { bridge } }],
        },
        {
            test: (file: string) => isEntryCss(file) || file.endsWith('.css'),
            resourceQuery: /^$/u,
            enforce: 'pre',
            use: [{ loader: loaderPath('css_loader'), options: { bridge } }],
        },
    ]
}
