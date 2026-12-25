import fs from 'node:fs/promises'
import path from 'node:path'
import { EMBEDDED_EXTENSIONS } from '@tailwind-x/frontend'
import { compareUtf8, TxError } from '@tailwind-x/model'
import { InputContext } from './input_context.ts'

/**
 * The extensions the frontend analyzes, embedded frontends included (their script regions); every other matched file
 * is scanned by Oxide only.
 */
const MODULE_EXTENSIONS = new Set([
    ...EMBEDDED_EXTENSIONS,
    '.ts',
    '.tsx',
    '.mts',
    '.cts',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
])

export function isModuleFile(file: string): boolean {
    return MODULE_EXTENSIONS.has(path.extname(file))
}

/** Discovers an entry’s regular files with its normalized include/exclude membership. */
export class SourceFiles {
    readonly #root: string
    readonly #contexts = new WeakMap<
        readonly string[],
        Map<readonly string[], InputContext>
    >()

    constructor(root: string) {
        this.#root = root
    }

    /** Configured membership of a known file, without reading unrelated entries' directories. */
    selects(
        file: string,
        include: readonly string[],
        exclude: readonly string[]
    ): boolean {
        return this.#context(include, exclude, 'sources').selects(file)
    }

    /** The matched files, absolute, in UTF-8 order. */
    async match(
        include: readonly string[],
        exclude: readonly string[],
        configKey: string
    ): Promise<string[]> {
        const { include: patterns, exclude: excludes } = this.#context(
            include,
            exclude,
            configKey
        )
        const found = new Set<string>()
        for await (const entry of fs.glob(patterns, {
            cwd: this.#root,
            exclude: excludes,
            withFileTypes: true,
        })) {
            if (entry.isDirectory()) continue
            const file = path.resolve(this.#root, entry.parentPath, entry.name)
            if (!entry.isFile()) this.#irregular(file, entry.isSymbolicLink())
            found.add(file)
        }
        return [...found].sort(compareUtf8)
    }

    #context(
        include: readonly string[],
        exclude: readonly string[],
        key: string
    ): InputContext {
        let byExclude = this.#contexts.get(include)
        if (!byExclude) this.#contexts.set(include, (byExclude = new Map()))
        let context = byExclude.get(exclude)
        if (!context)
            byExclude.set(
                exclude,
                (context = new InputContext(this.#root, include, exclude, key))
            )
        return context
    }

    #irregular(file: string, link: boolean): never {
        throw new TxError(
            'TX0004',
            `source ${path.relative(this.#root, file)} is ${link ? 'a symbolic link' : 'not a regular file'}`,
            {
                location: { file, line: 1, column: 1 },
                suggestedResolution:
                    'Point include at the real file, or exclude the link.',
            }
        )
    }
}
