import fs from 'node:fs/promises'
import path from 'node:path'
import { compareUtf8, sha256 } from '@tailwind-x/model'

/**
 * TX's code version (architecture §7: a change of code version gives a miss): the
 * digest of every file of TX's own running code. A published install runs
 * from a package's `dist/`, which holds everything TX bundles, so that tree is
 * the code. A workspace run under the source condition runs from
 * `packages/<name>/src/`, so the code is every package's sources, tests and
 * fixtures left out. Node's major version is part of it, as the runtime that
 * executes the derivation.
 */
export async function codeVersionOf(moduleFile: string): Promise<string> {
    const root = await packageRootOf(path.dirname(moduleFile))
    const relative = path.relative(root, moduleFile).split(path.sep)
    const trees =
        relative[0] === 'src'
            ? await sourceTrees(path.dirname(root))
            : [path.join(root, relative[0] ?? '')]
    const files: string[] = []
    for (const tree of trees) await collect(tree, files)
    files.sort(compareUtf8)
    const parts = [`node ${process.versions.node.split('.')[0]}`]
    for (const file of files)
        parts.push(
            `${path.relative(root, file)}\n${sha256(await fs.readFile(file))}`
        )
    return sha256(parts.join('\n'))
}

async function packageRootOf(start: string): Promise<string> {
    let current = start
    for (;;) {
        try {
            await fs.access(path.join(current, 'package.json'))
            return current
        } catch {
            const parent = path.dirname(current)
            if (parent === current) return start
            current = parent
        }
    }
}

/** `packages/*\/src` of the workspace that holds a source-run package. */
async function sourceTrees(packagesDirectory: string): Promise<string[]> {
    const names = await fs.readdir(packagesDirectory)
    const trees: string[] = []
    for (const name of names.sort(compareUtf8)) {
        const src = path.join(packagesDirectory, name, 'src')
        const stat = await fs.stat(src).catch(() => null)
        if (stat?.isDirectory()) trees.push(src)
    }
    return trees
}

const SKIPPED = new Set(['__tests__', 'fixtures', 'node_modules'])

async function collect(directory: string, out: string[]): Promise<void> {
    const entries = await fs
        .readdir(directory, { withFileTypes: true })
        .catch(() => [])
    for (const entry of entries) {
        const full = path.join(directory, entry.name)
        if (entry.isDirectory()) {
            if (!SKIPPED.has(entry.name)) await collect(full, out)
        } else if (entry.isFile() && !/\.test\.tsx?$/u.test(entry.name))
            out.push(full)
    }
}
