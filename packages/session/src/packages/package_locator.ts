import fs from 'node:fs/promises'
import path from 'node:path'
import { isInside } from '@tailwind-x/compiler'
import { TxError } from '@tailwind-x/model'

/** Where a configured package's index is: the file, the directory its shards and sidecars must stay in, the package root. */
export interface LocatedPackage {
    readonly specifier: string
    /** The installed package's directory (realpath), or the index's directory for a path specifier. */
    readonly root: string
    /** The index file (realpath). */
    readonly index: string
}

// The fallbacks when package.json names no index (getting-started "Libraries").
const FALLBACKS = [
    'tx/package.txm',
    'dist/tx/package.txm',
    'package.txm',
    'dist/package.txm',
]

/**
 * Finds a configured package's index (configuration "`packages`"): a path specifier (`./`, `/`, or ending in `.txm` /
 * `.json`) names the index itself; a package name is found the way Node finds a package directory, from the project
 * root up through each `node_modules`, then `txManifest` (or `tx.manifest`) in its package.json names the index, else
 * the fallbacks. Every path is a realpath, and the index stays inside its package. Each failure is TX1602; a missing
 * index carries (`details.specifier`, `details.awaitedFiles`) the files whose creation would resolve it: the path
 * specifier's file, the file `txManifest` names, or every fallback. A package that is not installed carries none: an
 * install is no edit a session follows.
 */
export class PackageLocator {
    readonly #root: string

    constructor(root: string) {
        this.#root = root
    }

    async locate(specifier: string): Promise<LocatedPackage> {
        if (isPathSpecifier(specifier)) {
            const file = path.resolve(this.#root, specifier)
            const index = await realpath(
                file,
                specifier,
                'has no index at this path'
            )
            return { specifier, root: path.dirname(index), index }
        }
        const root = await this.#packageDirectory(specifier)
        const manifest = await readManifest(root, specifier)
        const named = manifest.txManifest ?? manifest.tx?.manifest
        if (named !== undefined) {
            if (typeof named !== 'string')
                throw notFound(
                    specifier,
                    'names an index in package.json that is not a string'
                )
            const file = path.resolve(root, named)
            const index = await realpath(
                file,
                specifier,
                `names ${named}, which does not exist`
            )
            if (!isInside(root, index))
                throw notFound(
                    specifier,
                    `names ${named}, which is outside the package`
                )
            return { specifier, root, index }
        }
        for (const fallback of FALLBACKS) {
            const index = await fs
                .realpath(path.join(root, fallback))
                .catch(() => null)
            if (index !== null && isInside(root, index))
                return { specifier, root, index }
        }
        throw notFound(
            specifier,
            'has no tailwind-x package index: package.json names none (txManifest) and none of ' +
                `${FALLBACKS.join(', ')} exists`,
            FALLBACKS.map((fallback) => path.join(root, fallback))
        )
    }

    async #packageDirectory(name: string): Promise<string> {
        for (
            let directory = this.#root;
            ;
            directory = path.dirname(directory)
        ) {
            const candidate = path.join(
                directory,
                'node_modules',
                name,
                'package.json'
            )
            const found = await fs.realpath(candidate).catch(() => null)
            if (found !== null) return path.dirname(found)
            if (path.dirname(directory) === directory) break
        }
        throw notFound(name, 'is not installed')
    }
}

/** A specifier that names an index file rather than a package. */
export function isPathSpecifier(specifier: string): boolean {
    return (
        specifier.startsWith('.') ||
        path.isAbsolute(specifier) ||
        specifier.endsWith('.txm') ||
        specifier.endsWith('.json')
    )
}

/** The realpath of an index `file`; TX1602 when it does not exist, awaiting its creation. */
async function realpath(
    file: string,
    specifier: string,
    problem: string
): Promise<string> {
    try {
        return await fs.realpath(file)
    } catch {
        throw notFound(specifier, problem, [file])
    }
}

async function readManifest(
    root: string,
    specifier: string
): Promise<{
    readonly txManifest?: unknown
    readonly tx?: { readonly manifest?: unknown }
}> {
    try {
        const parsed: unknown = JSON.parse(
            await fs.readFile(path.join(root, 'package.json'), 'utf8')
        )
        return parsed !== null && typeof parsed === 'object' ? parsed : {}
    } catch {
        throw notFound(specifier, 'has a package.json that is not JSON')
    }
}

/** TX1602 for `specifier`; `awaited` are the files whose creation would resolve it. */
function notFound(
    specifier: string,
    problem: string,
    awaited: readonly string[] = []
): TxError {
    return new TxError('TX1602', `the linked package ${specifier} ${problem}`, {
        suggestedResolution:
            'Install the package, or point packages at its index; a library publishes one with tx package (package.linked in its config).',
        ...(awaited.length === 0
            ? {}
            : { details: { specifier, awaitedFiles: awaited } }),
    })
}

/** The files a TX1602 of `specifier` awaits (`notFound`), or `null` when the error awaits none. */
export function awaitedFilesOf(
    error: unknown
): { readonly specifier: string; readonly files: readonly string[] } | null {
    if (!(error instanceof TxError)) return null
    const details = error.diagnostic.details
    const files = details?.awaitedFiles
    return error.diagnostic.code === 'TX1602' &&
        typeof details?.specifier === 'string' &&
        Array.isArray(files)
        ? { specifier: details.specifier, files: files as string[] }
        : null
}
