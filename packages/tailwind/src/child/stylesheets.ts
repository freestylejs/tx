/**
 * Stylesheet resolution for Tailwind's `@import`, the way Tailwind's own Node integration resolves it: a relative or
 * absolute path as is (adding `.css`), and a package through its `style` export, its `style` field, or the file named
 * by the subpath. Packages are found in `node_modules` directories from the importer upwards; NODE_PATH plays no part
 *.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { ReadRecorder } from './recorder.ts'

const CONDITIONS = ['style', 'default'] as const

/** What a stylesheet brings in: another one (`@import`, `@reference`) or a module (`@plugin`, `@config`). */
export type Brought = 'stylesheet' | 'module'

/** What a stylesheet brings in and no load gives: it is not there, or it fails when it loads. */
export class NotLoadedError extends Error {
    readonly kind: Brought
    /** As the stylesheet writes it. */
    readonly id: string
    /** The directory of the stylesheet that brings `id` in. */
    readonly base: string
    readonly missingPaths: readonly string[]

    constructor(
        kind: Brought,
        id: string,
        base: string,
        message: string,
        missingPaths: readonly string[] = []
    ) {
        super(message)
        this.name = 'NotLoadedError'
        this.kind = kind
        this.id = id
        this.base = base
        this.missingPaths = missingPaths
    }
}

interface PackageManifest {
    readonly exports?: unknown
    readonly style?: unknown
}

export class StylesheetResolver {
    readonly #recorder: Pick<ReadRecorder, 'readRecorded'>

    constructor(recorder: Pick<ReadRecorder, 'readRecorded'>) {
        this.#recorder = recorder
    }

    /** The absolute path `id` names when imported from a stylesheet in `base`. */
    resolve(id: string, base: string): string {
        const attempted = new Set<string>()
        const resolved =
            id.startsWith('.') || path.isAbsolute(id)
                ? fileCandidate(path.resolve(base, id), attempted)
                : this.#resolvePackage(id, base, attempted)
        if (resolved === null)
            throw new NotLoadedError(
                'stylesheet',
                id,
                base,
                `cannot resolve stylesheet "${id}" from ${base}`,
                [...attempted]
            )
        return resolved
    }

    #resolvePackage(
        id: string,
        base: string,
        attempted: Set<string>
    ): string | null {
        const parts = id.split('/')
        const nameLength = id.startsWith('@') ? 2 : 1
        const name = parts.slice(0, nameLength).join('/')
        const subpath = parts.slice(nameLength).join('/')
        for (let dir = path.resolve(base); ; dir = path.dirname(dir)) {
            const packageDir = path.join(dir, 'node_modules', name)
            const manifestPath = path.join(packageDir, 'package.json')
            attempted.add(manifestPath)
            if (fs.existsSync(manifestPath)) {
                const manifest = JSON.parse(
                    this.#recorder.readRecorded('manifest', manifestPath)
                ) as PackageManifest
                return resolveInPackage(
                    fs.realpathSync(packageDir),
                    manifest,
                    subpath,
                    attempted
                )
            }
            if (path.dirname(dir) === dir) return null
        }
    }
}

function resolveInPackage(
    packageDir: string,
    manifest: PackageManifest,
    subpath: string,
    attempted: Set<string>
): string | null {
    const key = subpath === '' ? '.' : `./${subpath}`
    if (manifest.exports !== undefined && manifest.exports !== null) {
        const target = exportTarget(manifest.exports, key)
        return target === null
            ? null
            : fileCandidate(path.resolve(packageDir, target), attempted)
    }
    if (subpath === '') {
        if (typeof manifest.style === 'string')
            return fileCandidate(
                path.resolve(packageDir, manifest.style),
                attempted
            )
        return fileCandidate(path.join(packageDir, 'index.css'), attempted)
    }
    return fileCandidate(path.resolve(packageDir, subpath), attempted)
}

/** The `exports` target of `key` under the `style` condition, with `*` patterns. */
function exportTarget(exports: unknown, key: string): string | null {
    const map =
        typeof exports === 'string' ||
        Array.isArray(exports) ||
        !Object.keys(exports as object).some((k) => k.startsWith('.'))
            ? { '.': exports }
            : (exports as Record<string, unknown>)
    if (key in map) return conditionTarget(map[key], '')
    for (const [pattern, value] of Object.entries(map)) {
        const star = pattern.indexOf('*')
        if (star === -1) continue
        const prefix = pattern.slice(0, star)
        const suffix = pattern.slice(star + 1)
        if (
            key.startsWith(prefix) &&
            key.endsWith(suffix) &&
            key.length >= prefix.length + suffix.length
        )
            return conditionTarget(
                value,
                key.slice(prefix.length, key.length - suffix.length)
            )
    }
    return null
}

function conditionTarget(value: unknown, star: string): string | null {
    if (typeof value === 'string') return value.replaceAll('*', star)
    if (Array.isArray(value)) {
        for (const item of value) {
            const target = conditionTarget(item, star)
            if (target !== null) return target
        }
        return null
    }
    if (value === null || typeof value !== 'object') return null
    for (const [condition, nested] of Object.entries(value)) {
        if (!(CONDITIONS as readonly string[]).includes(condition)) continue
        const target = conditionTarget(nested, star)
        if (target !== null && target.endsWith('.css')) return target
    }
    return null
}

function fileCandidate(file: string, attempted: Set<string>): string | null {
    for (const candidate of [
        file,
        `${file}.css`,
        path.join(file, 'index.css'),
    ]) {
        attempted.add(candidate)
        try {
            if (fs.statSync(candidate).isFile()) return candidate
        } catch {
            // not this candidate
        }
    }
    return null
}
