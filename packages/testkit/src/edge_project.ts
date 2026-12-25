/**
 * Projects for live tests: a temporary root (its real path) holding the given files, removed when the test finishes.
 * `edgeProject` also installs an edge's Tailwind (packages/testkit/edges): `node_modules` links its `tailwindcss` and
 * `@tailwindcss/oxide`, as a pnpm project links them.
 */
import {
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { onTestFinished } from 'vitest'

export type Edge = '4.0.0' | '4.1.10' | '4.2.4' | '4.3.3' | '4.3.5'

export type ProjectFiles = Readonly<Record<string, string>>

const EDGES_DIR = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../edges'
)

/** The real directory of a package an edge installs. */
export function edgePackage(edge: Edge, name: string): string {
    return realpathSync(
        path.join(EDGES_DIR, `tw-${edge}`, 'node_modules', name)
    )
}

/** Writes `files` under `root`, creating directories. */
export function writeProjectFiles(root: string, files: ProjectFiles): void {
    for (const [name, text] of Object.entries(files)) {
        const file = path.join(root, name)
        mkdirSync(path.dirname(file), { recursive: true })
        writeFileSync(file, text)
    }
}

/** A fresh project root holding `files`; removed after the current test. */
export function tempProject(
    files: ProjectFiles,
    prefix = 'tx-project-'
): string {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    writeProjectFiles(root, files)
    return root
}

/** Links `node_modules/<name>` of `root` to `target`. */
export function linkPackage(root: string, name: string, target: string): void {
    const link = path.join(root, 'node_modules', name)
    mkdirSync(path.dirname(link), { recursive: true })
    rmSync(link, { force: true })
    symlinkSync(target, link, 'dir')
}

/** A project root holding `files`, with the edge's Tailwind and Oxide installed. */
export function edgeProject(edge: Edge, files: ProjectFiles): string {
    const root = tempProject(files, `tx-${edge}-`)
    for (const name of ['tailwindcss', '@tailwindcss/oxide'])
        linkPackage(root, name, edgePackage(edge, name))
    return root
}
