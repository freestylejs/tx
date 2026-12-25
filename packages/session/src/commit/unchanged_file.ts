import fs from 'node:fs/promises'
import path from 'node:path'
import { sha256 } from '@tailwind-x/model'

/**
 * Whether `file` still is what a commit wrote there: a regular file whose bytes have `digest`, reached from `root`
 * through real directories only (no symbolic link or junction on its way, and none in its place). Anything that cannot
 * be read is not.
 */
export async function isUnchangedFile(
    root: string,
    file: string,
    digest: string
): Promise<boolean> {
    const relative = path.relative(root, file)
    if (
        relative === '' ||
        relative === '..' ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
    )
        return false
    const segments = relative.split(path.sep)
    try {
        let current = root
        for (const segment of segments.slice(0, -1)) {
            current = path.join(current, segment)
            if (!(await fs.lstat(current)).isDirectory()) return false
        }
        if (!(await fs.lstat(file)).isFile()) return false
        return sha256(await fs.readFile(file)) === digest
    } catch {
        return false
    }
}
