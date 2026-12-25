import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * The project files `tx init` reads and writes: a missing file reads as `null`, and every write is staged next to
 * its file and renamed into place, so a file is either as it was or as written.
 */
export class ProjectFiles {
    /** The file's text; `null` when it does not exist. */
    async read(file: string): Promise<string | null> {
        try {
            return await fs.readFile(file, 'utf8')
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
            throw error
        }
    }

    /** Whether something (a file, a directory, a link) is at `file`. */
    async exists(file: string): Promise<boolean> {
        return (await fs.lstat(file).catch(() => null)) !== null
    }

    async isSymbolicLink(file: string): Promise<boolean> {
        return (
            (await fs.lstat(file).catch(() => null))?.isSymbolicLink() === true
        )
    }

    /** Writes `text` to `file` (its directory created), through a staged file and a rename. */
    async write(file: string, text: string): Promise<void> {
        await fs.mkdir(path.dirname(file), { recursive: true })
        const staged = `${file}.tx-init-${process.pid}.tmp`
        try {
            await fs.writeFile(staged, text, { flag: 'wx' })
            await fs.rename(staged, file)
        } finally {
            await fs.rm(staged, { force: true })
        }
    }
}
