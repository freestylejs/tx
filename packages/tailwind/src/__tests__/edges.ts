/**
 * The edge installs (packages/testkit/edges): private packages pinning tailwindcss and @tailwindcss/oxide exactly, and
 * an in-process design-system loader for tests that need no host child.
 */
import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type {
    TwCompiler,
    TwDesignSystem,
    TwLibrary,
    TwLoadHooks,
} from '../child/design_system.ts'
import { ReadRecorder } from '../child/recorder.ts'
import { StylesheetResolver } from '../child/stylesheets.ts'

export const EDGES = ['4.0.0', '4.1.10', '4.2.4', '4.3.5'] as const
export type Edge = (typeof EDGES)[number]

const packageRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
)

export function edgeRoot(edge: Edge): string {
    return path.resolve(packageRoot, '../testkit/edges', `tw-${edge}`)
}

/** The real directory of the edge's tailwindcss package. */
export function edgeTailwindDir(edge: Edge): string {
    return edgePackageDir(edge, 'tailwindcss')
}

/** The real directory of a package the edge installs (`@tailwindcss/oxide`, `tw-animate-css`). */
export function edgePackageDir(edge: Edge, name: string): string {
    return realpathSync(path.join(edgeRoot(edge), 'node_modules', name))
}

/** Tailwind's design system and a compiler factory for the same CSS and hooks. */
export async function loadEdgeWithCompiler(
    edge: Edge,
    css = '@import "tailwindcss";'
): Promise<{
    ds: TwDesignSystem
    version: string
    compile: () => Promise<TwCompiler>
}> {
    const dir = edgeTailwindDir(edge)
    const manifest = JSON.parse(
        readFileSync(path.join(dir, 'package.json'), 'utf8')
    ) as {
        version: string
        exports: { '.': { import: string } }
    }
    const library = (await import(
        pathToFileURL(path.join(dir, manifest.exports['.'].import)).href
    )) as TwLibrary
    const stylesheets = new StylesheetResolver(new ReadRecorder(packageRoot))
    const hooks: TwLoadHooks = {
        base: edgeRoot(edge),
        async loadStylesheet(id, from) {
            const file =
                id === 'tailwindcss' || id.startsWith('tailwindcss/')
                    ? stylesheets.resolve(id.replace(/^tailwindcss/u, '.'), dir)
                    : stylesheets.resolve(id, from)
            return {
                path: file,
                base: path.dirname(file),
                content: readFileSync(file, 'utf8'),
            }
        },
        // Fixture plugins and configs: a file path, imported natively (every 4.x release reads `module` and `base`).
        async loadModule(id, from) {
            const file = path.resolve(from, id)
            const loaded = (await import(pathToFileURL(file).href)) as {
                default?: unknown
            }
            return {
                path: file,
                base: path.dirname(file),
                module: loaded.default ?? loaded,
            }
        },
    }
    return {
        // oxlint-disable-next-line no-underscore-dangle -- Tailwind's own API name
        ds: await library.__unstable__loadDesignSystem(css, hooks),
        version: manifest.version,
        compile: () => library.compile(css, hooks),
    }
}

/** Tailwind's design system for the given CSS and edge, loaded in this process. */
export async function loadEdgeDesignSystem(
    edge: Edge,
    css = '@import "tailwindcss";'
): Promise<{ ds: TwDesignSystem; version: string }> {
    const { ds, version } = await loadEdgeWithCompiler(edge, css)
    return { ds, version }
}
