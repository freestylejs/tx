/**
 * The workspace's own source files, as the architecture tests read them (architecture §5): every file under each package's
 * `src`, its imports, and where a workspace import lands through the `@tailwind-x/source` condition.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** The workspace's `packages/` directory. */
export const PACKAGES_DIR = path.resolve(import.meta.dirname, '../../../..')

export interface SourceFile {
    /** The package directory name (`model`, `core`). */
    readonly pkg: string
    /** Relative to {@link PACKAGES_DIR}, `/`-separated. */
    readonly file: string
    /** Under a `__tests__` directory, or a `.test.ts` file. */
    readonly test: boolean
    readonly text: string
}

function walk(
    dir: string,
    pkg: string,
    inTests: boolean,
    out: SourceFile[]
): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === 'fixtures')
                continue
            walk(full, pkg, inTests || entry.name === '__tests__', out)
        } else if (/\.(?:ts|tsx|mts|cts|js|mjs)$/u.test(entry.name))
            out.push({
                pkg,
                file: path
                    .relative(PACKAGES_DIR, full)
                    .split(path.sep)
                    .join('/'),
                test: inTests || /\.test\.tsx?$/u.test(entry.name),
                text: readFileSync(full, 'utf8'),
            })
    }
}

/** Every source file of every package, tests included (each marked). */
export function packageSources(): SourceFile[] {
    const sources: SourceFile[] = []
    for (const pkg of readdirSync(PACKAGES_DIR)) {
        const src = path.join(PACKAGES_DIR, pkg, 'src')
        if (existsSync(src)) walk(src, pkg, false, sources)
    }
    return sources
}

/** A module specifier; `(?<!@)` keeps a CSS `@import "tailwindcss"` quoted in a comment from counting. */
const IMPORT =
    /(?:\bfrom\s*|(?<!@)\bimport\s*\(\s*|(?<!@)\bimport\s+|\brequire\s*\(\s*)['"]([^'"]+)['"]/gu

export const importsOf = (text: string): string[] =>
    [...text.matchAll(IMPORT)].map((match) => match[1]!)

interface Manifest {
    readonly name: string
    readonly exports?: Record<string, unknown>
}

/**
 * Where a workspace file's import lands: a relative specifier beside the file, a workspace package (`@tailwind-x/*`,
 * `@tailwind-x/core`) at its export's `@tailwind-x/source` file. Anything else leaves the workspace (`null`).
 */
export class WorkspaceResolver {
    /** Package name → its exports' source files by subpath (`.`, `./merge`), relative to {@link PACKAGES_DIR}. */
    readonly #entries = new Map<string, Map<string, string>>()

    constructor() {
        for (const pkg of readdirSync(PACKAGES_DIR)) {
            const file = path.join(PACKAGES_DIR, pkg, 'package.json')
            if (!existsSync(file)) continue
            const manifest = JSON.parse(readFileSync(file, 'utf8')) as Manifest
            const entries = new Map<string, string>()
            for (const [subpath, target] of Object.entries(
                manifest.exports ?? {}
            )) {
                const source = (target as Record<string, unknown> | null)?.[
                    '@tailwind-x/source'
                ]
                if (typeof source === 'string')
                    entries.set(subpath, path.posix.join(pkg, source))
            }
            this.#entries.set(manifest.name, entries)
        }
    }

    resolve(from: string, specifier: string): string | null {
        if (specifier.startsWith('.'))
            return path.posix.join(path.posix.dirname(from), specifier)
        const scoped = specifier.startsWith('@')
        const parts = specifier.split('/')
        const name = parts.slice(0, scoped ? 2 : 1).join('/')
        const rest = parts.slice(scoped ? 2 : 1)
        const subpath = rest.length === 0 ? '.' : `./${rest.join('/')}`
        return this.#entries.get(name)?.get(subpath) ?? null
    }
}

/** The import graph of a set of sources: which files each file reaches through its static and dynamic imports. */
export class ImportGraph {
    readonly #edges = new Map<string, readonly string[]>()

    constructor(sources: readonly SourceFile[], resolver: WorkspaceResolver) {
        for (const source of sources)
            this.#edges.set(
                source.file,
                importsOf(source.text).flatMap((specifier) => {
                    const target = resolver.resolve(source.file, specifier)
                    return target === null ? [] : [target]
                })
            )
    }

    /** Every file `root` reaches, itself included. */
    reachable(root: string): Set<string> {
        const seen = new Set<string>([root])
        const queue = [root]
        while (queue.length > 0)
            for (const next of this.#edges.get(queue.pop()!) ?? [])
                if (!seen.has(next)) {
                    seen.add(next)
                    queue.push(next)
                }
        return seen
    }
}
