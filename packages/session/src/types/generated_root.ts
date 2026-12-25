import fs from 'node:fs/promises'
import path from 'node:path'
import { compareUtf8, TxError } from '@tailwind-x/model'
import { GENERATED_BANNER } from '@tailwind-x/typegen'

const BANNER = Buffer.from(`${GENERATED_BANNER}\n`)

/**
 * The generated-state directory (`typegen.output`, default `.tx`): strictly
 * inside the project root (TX0004 otherwise). Only a file that starts with the
 * generated banner is TX's to replace or remove; anything else in it stays.
 */
export class GeneratedRoot {
    /** Relative to the project root, with `/` separators. */
    readonly output: string
    readonly directory: string
    readonly #root: string

    constructor(root: string, output: string) {
        this.#root = root
        this.directory = path.resolve(root, output)
        const relative = path.relative(root, this.directory)
        if (
            relative === '' ||
            relative.startsWith('..') ||
            path.isAbsolute(relative)
        )
            throw new TxError(
                'TX0004',
                `typegen.output ${output} is not inside the project root ${root}`,
                {
                    details: { key: 'typegen.output', path: this.directory },
                    suggestedResolution:
                        'Point typegen.output at a directory inside the project, such as .tx.',
                }
            )
        this.output = relative.split(path.sep).join('/')
    }

    /** Every generated file in the directory, relative to the project root with `/` separators, in UTF-8 order. */
    async files(): Promise<string[]> {
        const found: string[] = []
        const stat = await fs.lstat(this.directory).catch(() => null)
        if (stat === null) return found
        if (!stat.isDirectory())
            throw new TxError(
                'TX0004',
                `typegen.output ${this.output} is not a directory`,
                { details: { key: 'typegen.output', path: this.directory } }
            )
        await this.#walk(this.directory, found)
        return found.sort(compareUtf8)
    }

    /** The text of a generated file, or `null` when it is absent. */
    async read(file: string): Promise<string | null> {
        return fs
            .readFile(path.resolve(this.#root, file), 'utf8')
            .catch(() => null)
    }

    async #walk(directory: string, found: string[]): Promise<void> {
        for (const entry of await fs.readdir(directory, {
            withFileTypes: true,
        })) {
            const full = path.join(directory, entry.name)
            if (entry.isDirectory()) await this.#walk(full, found)
            else if (entry.isFile() && (await isGenerated(full)))
                found.push(
                    path.relative(this.#root, full).split(path.sep).join('/')
                )
        }
    }
}

async function isGenerated(file: string): Promise<boolean> {
    const handle = await fs.open(file, 'r')
    try {
        const head = Buffer.alloc(BANNER.length)
        const { bytesRead } = await handle.read(head, 0, BANNER.length, 0)
        return bytesRead === BANNER.length && head.equals(BANNER)
    } finally {
        await handle.close()
    }
}
