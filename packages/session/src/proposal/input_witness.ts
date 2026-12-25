import fs from 'node:fs/promises'
import { compareUtf8, type ReadEntry, sha256 } from '@tailwind-x/model'

/** Read kinds whose digest names a file's bytes (directory listings and presence probes do not). */
const BYTE_READS = new Set<ReadEntry['kind']>([
    'module',
    'file',
    'stylesheet',
    'manifest',
])

/** Whether a recorded read names a file's bytes by its digest. */
export const isByteRead = (read: ReadEntry): boolean =>
    read.digest !== null && BYTE_READS.has(read.kind)

/** A file as it is now: the digest of its bytes, of its listing for a directory, `null` when it cannot be read. */
export async function observe(file: string): Promise<string | null> {
    try {
        const stat = await fs.stat(file)
        if (!stat.isDirectory()) return sha256(await fs.readFile(file))
        const names = (await fs.readdir(file)).sort(compareUtf8)
        return `listing:${sha256(names.join('\u0000'))}`
    } catch {
        return null
    }
}

/**
 * What a set of files was when a proposal began (session reference C4): observed again after the run, any difference
 * makes the proposal `stale`.
 */
export class InputWitness {
    readonly #seen: ReadonlyMap<string, string | null>

    private constructor(seen: ReadonlyMap<string, string | null>) {
        this.#seen = seen
    }

    static async of(files: Iterable<string>): Promise<InputWitness> {
        const unique = [...new Set(files)]
        const seen = await Promise.all(
            unique.map(async (file) => [file, await observe(file)] as const)
        )
        return new InputWitness(new Map(seen))
    }

    /** Whether any witnessed file is not what it was. */
    moved(): Promise<boolean> {
        return differs(this.#seen)
    }
}

/** Whether any file is not what `expected` says (its digest, `null` for unreadable). */
export async function differs(
    expected: ReadonlyMap<string, string | null>
): Promise<boolean> {
    const checks = await Promise.all(
        [...expected].map(
            async ([file, digest]) => (await observe(file)) !== digest
        )
    )
    return checks.some(Boolean)
}
