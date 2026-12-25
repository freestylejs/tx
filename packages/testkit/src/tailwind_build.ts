/**
 * Tailwind's own CSS, the control a TX rendering or recording is compared with: an entry stylesheet built by an edge's
 * real `tailwindcss` (`compile(entry).build(candidates)`), its stylesheets loaded from that package.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { type Edge, edgePackage } from './edge_project.ts'

/** The entry built by the edge's Tailwind for exactly `candidates`. */
export async function tailwindBuild(
    edge: Edge,
    entry: string,
    candidates: readonly string[]
): Promise<string> {
    const pkg = edgePackage(edge, 'tailwindcss')
    const manifest = JSON.parse(
        await fs.readFile(path.join(pkg, 'package.json'), 'utf8')
    ) as {
        exports: Record<string, string | { style?: string; default?: string }>
    }
    const loadStylesheet = async (id: string, base: string) => {
        let file: string
        if (id.startsWith('.')) file = path.resolve(base, id)
        else if (id === 'tailwindcss') file = path.join(pkg, 'index.css')
        else {
            const target =
                manifest.exports[`./${id.slice('tailwindcss/'.length)}`]
            file = path.join(
                pkg,
                typeof target === 'string'
                    ? target
                    : (target?.style ?? target?.default ?? '')
            )
        }
        return {
            path: file,
            base: path.dirname(file),
            content: await fs.readFile(file, 'utf8'),
        }
    }
    const { compile } = (await import(
        pathToFileURL(path.join(pkg, 'dist/lib.mjs')).href
    )) as {
        compile(
            css: string,
            options: { base: string; loadStylesheet: typeof loadStylesheet }
        ): Promise<{ build(candidates: string[]): string }>
    }
    const compiler = await compile(entry, { base: pkg, loadStylesheet })
    return compiler.build([...candidates])
}
