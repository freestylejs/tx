// Declaration files the editor needs to type-check a session exactly as the
// installed packages declare themselves: the tailwind-x facade and the
// @tailwind-x packages it reaches, React's types and csstype. They are read
// from a cell's install and flattened to `node_modules/<name>/...` paths.
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import type { EditorTypesInfo } from '../shared/protocol.ts'
import { Reader } from '../shared/reader.ts'

const ROOTS = ['@tailwind-x/core', '@types/react', '@types/react-dom']
const FOLLOW = /^(?:@tailwind-x\/.+|csstype|@types\/react(?:-dom)?)$/u
const DECLARATION = /\.d\.[cm]?ts$/u

/** The names a package depends on or expects as peers, from its manifest. */
function dependencyNames(manifest: Reader): string[] {
    return ['dependencies', 'peerDependencies'].flatMap((field) =>
        Object.keys(manifest.optionalChild(field)?.stringRecord() ?? {})
    )
}

/**
 * Where a package's subpaths resolve for a TypeScript that reads no `exports`: each `exports` entry with a `types`
 * target becomes a `paths` entry (`.` is the package name, `./x` is `<name>/x`; `*` stays a pattern).
 */
function typePaths(name: string, manifest: Reader): Record<string, string[]> {
    const exported = manifest.optionalChild('exports')
    if (!exported?.isObject()) return {}
    const paths: Record<string, string[]> = {}
    for (const [subpath, target] of Object.entries(
        exported.asRecord((entry) => entry)
    )) {
        if (!subpath.startsWith('.') || !target.isObject()) continue
        // A `types` that is a condition table is not a file: the package's own `types` field serves those.
        const entry = target.optionalChild('types')
        if (!entry?.isString()) continue
        const types = entry.asString()
        const specifier = subpath === '.' ? name : `${name}/${subpath.slice(2)}`
        paths[specifier] = [
            `node_modules/${name}/${types.replace(/^\.\//u, '')}`,
        ]
    }
    return paths
}

export class EditorTypes {
    readonly #cache = new Map<string, EditorTypesInfo>()

    /** The declarations of a cell's install, keyed `node_modules/<package>/<file>`, and how its subpaths resolve. */
    of(cellDirectory: string): EditorTypesInfo {
        const cached = this.#cache.get(cellDirectory)
        if (cached) return cached
        const files: Record<string, string> = {}
        const paths: Record<string, string[]> = {}
        const seen = new Set<string>()
        const visit = (name: string, nodeModules: string) => {
            const linked = path.join(nodeModules, name)
            if (!existsSync(linked)) return
            const directory = realpathSync(linked)
            if (seen.has(name)) return
            seen.add(name)
            const manifestText = readFileSync(
                path.join(directory, 'package.json'),
                'utf8'
            )
            const manifest = Reader.json(manifestText, `${name}/package.json`)
            files[`node_modules/${name}/package.json`] = manifestText
            Object.assign(paths, typePaths(name, manifest))
            for (const file of this.#declarations(directory))
                files[`node_modules/${name}/${file}`] = readFileSync(
                    path.join(directory, file),
                    'utf8'
                )
            // A strict install places a package's dependencies beside it.
            const siblings = name.startsWith('@')
                ? path.resolve(directory, '..', '..')
                : path.resolve(directory, '..')
            for (const dependency of dependencyNames(manifest)) {
                if (!FOLLOW.test(dependency)) continue
                visit(dependency, siblings)
                visit(dependency, path.join(cellDirectory, 'node_modules'))
            }
        }
        for (const root of ROOTS)
            visit(root, path.join(cellDirectory, 'node_modules'))
        const info: EditorTypesInfo = { files, paths }
        this.#cache.set(cellDirectory, info)
        return info
    }

    #declarations(directory: string, prefix = ''): string[] {
        const found: string[] = []
        for (const entry of readdirSync(path.join(directory, prefix), {
            withFileTypes: true,
        })) {
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name
            if (entry.isDirectory()) {
                if (entry.name !== 'node_modules')
                    found.push(...this.#declarations(directory, relative))
            } else if (DECLARATION.test(entry.name)) {
                found.push(relative)
            }
        }
        return found
    }
}
