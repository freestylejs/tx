import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import type { TxFileId, TxWatchContext } from '../api/contracts.ts'

export const SOURCE_EXCLUDES = ['**/node_modules/**', '**/.git/**'] as const
const MAGIC = /[*?[\]{}()!]/u
const slash = (file: string): string => file.split(path.sep).join('/')
const id = (file: string): TxFileId => path.resolve(file) as TxFileId

/** One coordinate system for discovery and watches; absolute patterns are normalized against their root. */
export class InputContext {
    readonly root: string
    readonly include: readonly string[]
    readonly exclude: readonly string[]

    constructor(
        root: string,
        include: readonly string[],
        exclude: readonly string[],
        configKey?: string,
        purpose: 'build' | 'repair' = 'build'
    ) {
        this.root = root
        const normalize = (patterns: readonly string[], key?: string) =>
            patterns.flatMap((pattern) => {
                try {
                    return [this.#relative(pattern, key)]
                } catch (error) {
                    if (
                        purpose === 'repair' &&
                        error instanceof TxError &&
                        error.diagnostic.code === 'TX0004'
                    )
                        return []
                    throw error
                }
            })
        this.include = normalize(include, configKey && `${configKey}.include`)
        this.exclude = [
            ...(configKey === undefined ? [] : SOURCE_EXCLUDES),
            ...normalize(exclude, configKey && `${configKey}.exclude`),
        ]
    }

    #relative(pattern: string, key?: string): string {
        const relative = path.isAbsolute(pattern)
            ? path.relative(this.root, pattern)
            : path.normalize(pattern)
        if (
            key !== undefined &&
            (relative === '..' ||
                relative.startsWith(`..${path.sep}`) ||
                path.isAbsolute(relative))
        )
            throw new TxError(
                'TX0004',
                `${key} pattern ${JSON.stringify(pattern)} leaves the project root ${this.root}`,
                {
                    details: { key, pattern, root: this.root },
                    suggestedResolution:
                        'Write source patterns inside the project root; build another package with tx package and link it in packages.',
                }
            )
        return slash(relative)
    }

    selects(file: string): boolean {
        return selects(file, this.root, this.include, this.exclude, path)
    }

    /** Watch only the static base, but preserve the original normalized pattern coordinate system. */
    contexts(): TxWatchContext[] {
        return this.include.map((glob) => {
            const segments = glob.split('/')
            const magic = segments.findIndex((segment) => MAGIC.test(segment))
            const split = magic === -1 ? segments.length - 1 : magic
            return {
                directory: id(
                    path.resolve(this.root, ...segments.slice(0, split))
                ),
                root: id(this.root),
                include: [glob],
                exclude: this.exclude,
            }
        })
    }
}

/** A provider literal names either a file or a directory; unlike a configured include, it is recursive for a directory. */
export function providerPatterns(pattern: string): readonly string[] {
    if (MAGIC.test(pattern)) return [pattern]
    return [pattern, slash(path.join(pattern, '**/*'))]
}

export type MatchPath = Pick<
    typeof path,
    'relative' | 'isAbsolute' | 'resolve' | 'dirname' | 'sep' | 'matchesGlob'
>

function selects(
    file: string,
    root: string,
    include: readonly string[],
    exclude: readonly string[],
    platform: MatchPath,
    literalDirectory?: string
): boolean {
    const relative = platform.relative(root, file).split(platform.sep).join('/')
    const matches =
        literalDirectory === undefined
            ? include.some((pattern) => platform.matchesGlob(relative, pattern))
            : inDirectory(
                  file,
                  platform.resolve(root, literalDirectory),
                  platform
              )
    if (!matches) return false
    // Directory excludes prune the entire subtree in the discovery glob, not just the directory itself.
    for (
        let candidate = relative;
        ;
        candidate = path.posix.dirname(candidate)
    ) {
        if (exclude.some((pattern) => platform.matchesGlob(candidate, pattern)))
            return false
        if (path.posix.dirname(candidate) === candidate) break
    }
    return true
}

function inDirectory(
    file: string,
    directory: string,
    platform: MatchPath
): boolean {
    const relative = platform.relative(directory, file)
    return (
        relative !== '..' &&
        !relative.startsWith(`..${platform.sep}`) &&
        !platform.isAbsolute(relative)
    )
}

interface InputPlan {
    readonly files: readonly string[]
    readonly contexts: readonly {
        readonly root: string
        readonly directory: string
        readonly include: readonly string[]
        readonly exclude: readonly string[]
        readonly literalDirectory?: string
    }[]
}

/** Compiled once per plan; a file event never enumerates files or recalculates glob bases. */
export class InputMatcher {
    readonly #files: ReadonlySet<string>
    readonly #contexts: InputPlan['contexts']
    readonly #platform: MatchPath

    constructor(plan: InputPlan, platform: MatchPath = path) {
        this.#platform = platform
        this.#files = new Set(plan.files.map((file) => platform.resolve(file)))
        this.#contexts = plan.contexts
    }

    admits(file: string): boolean {
        const canonical = this.#platform.resolve(file)
        return (
            this.#files.has(canonical) ||
            this.#contexts.some((context) =>
                selects(
                    canonical,
                    context.root,
                    context.include,
                    context.exclude,
                    this.#platform,
                    context.literalDirectory
                )
            )
        )
    }
}
