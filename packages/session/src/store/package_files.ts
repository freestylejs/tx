import fs from 'node:fs/promises'
import path from 'node:path'
import { compareUtf8, sha256 } from '@tailwind-x/model'

/**
 * The content of an installed package (I3): every file under its directory, nested `node_modules` aside, as
 * `[path relative to the package, sha256]` in UTF-8 order. One changed byte anywhere in the package changes it, and it
 * names no absolute path, so the same install elsewhere has the same content.
 */
export async function packageFiles(
    directory: string
): Promise<(readonly [string, string])[]> {
    const files: string[] = []
    await collect(directory, files)
    files.sort(compareUtf8)
    return Promise.all(
        files.map(
            async (file) =>
                [
                    path.relative(directory, file).split(path.sep).join('/'),
                    sha256(await fs.readFile(file)),
                ] as const
        )
    )
}

async function collect(directory: string, out: string[]): Promise<void> {
    const entries = await fs.readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
        const full = path.join(directory, entry.name)
        if (entry.isDirectory()) {
            if (entry.name !== 'node_modules') await collect(full, out)
        } else if (entry.isFile()) out.push(full)
    }
}
