/**
 * Oxide, the project's own `@tailwindcss/oxide` (architecture §6): resolved from the project root and checked on load. Every
 * scan uses a new `Scanner` with no sources, so no state carries over between scans; it reads the given files itself
 * and scans given contents (a TX file's projected bytes) as they are.
 */
import path from 'node:path'
import {
    compareUtf8,
    type ScanContent,
    type SourceEntry,
} from '@tailwind-x/model'
import { resolveFrom } from './recorder.ts'
import { HostFailureError } from './state.ts'

interface OxideScanner {
    scanFiles(
        changed: readonly {
            readonly content: string
            readonly extension: string
        }[]
    ): string[]
    scan(): string[]
    /** The files the sources enumerate, after a `scan()`. */
    readonly files: string[]
}

interface OxideModule {
    readonly Scanner: new (options: {
        sources: readonly SourceEntry[]
    }) => OxideScanner
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

export class Oxide {
    readonly #module: OxideModule

    private constructor(module: OxideModule) {
        this.#module = module
    }

    /** The project's Oxide; TX1405 (`oxide-unavailable`) when it cannot be resolved, loaded or fails its check. */
    static async load(root: string): Promise<Oxide> {
        let url: string
        try {
            url = resolveFrom('@tailwindcss/oxide', root)
        } catch (error) {
            throw new HostFailureError(
                'oxide-unavailable',
                `@tailwindcss/oxide cannot be resolved from ${root}: ${messageOf(error)}`
            )
        }
        let loaded: Partial<OxideModule> & { default?: Partial<OxideModule> }
        try {
            loaded = (await import(url)) as typeof loaded
        } catch (error) {
            throw new HostFailureError(
                'oxide-unavailable',
                `@tailwindcss/oxide failed to load: ${messageOf(error)}`
            )
        }
        const module =
            typeof loaded.Scanner === 'function' ? loaded : loaded.default
        if (
            typeof module?.Scanner !== 'function' ||
            typeof module.Scanner.prototype?.scanFiles !== 'function'
        )
            throw new HostFailureError(
                'oxide-unavailable',
                '@tailwindcss/oxide has no Scanner with scanFiles'
            )
        return new Oxide(module as OxideModule)
    }

    /**
     * The distinct candidates Oxide finds in `files` and `contents`, in UTF-8 order. Files are read here (`read`
     * keeps them out of the read set) and scanned as contents: Oxide releases differ in whether `scanFiles` reads a
     * file outside the scanner's sources. A file that no longer exists has nothing to scan.
     */
    scan(
        files: readonly string[],
        contents: readonly ScanContent[],
        read: (file: string) => string
    ): string[] {
        const changed: ScanContent[] = []
        for (const file of files) {
            let content: string
            try {
                content = read(file)
            } catch (error) {
                if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT')
                    continue
                throw error
            }
            changed.push({ content, extension: path.extname(file).slice(1) })
        }
        changed.push(...contents)
        const scanner = new this.#module.Scanner({ sources: [] })
        let found: string[]
        try {
            found = scanner.scanFiles(
                changed.map(({ content, extension }) => ({
                    content,
                    extension,
                }))
            )
        } catch (error) {
            throw new HostFailureError(
                'oxide-unavailable',
                `@tailwindcss/oxide failed to scan: ${messageOf(error)}`
            )
        }
        return [...new Set(found)].sort(compareUtf8)
    }

    /**
     * The files Oxide enumerates for `sources`, as Tailwind's own integrations ask it: automatic detection is
     * every file under `root` (Tailwind's own auto source), before the entry's sources. Absolute, in UTF-8 order.
     */
    files(
        root: string,
        sources: readonly SourceEntry[],
        auto: boolean
    ): string[] {
        const scanner = new this.#module.Scanner({
            sources: [
                ...(auto
                    ? [{ base: root, pattern: '**/*', negated: false }]
                    : []),
                ...sources,
            ],
        })
        try {
            scanner.scan()
            return [...new Set(scanner.files)].sort(compareUtf8)
        } catch (error) {
            throw new HostFailureError(
                'oxide-unavailable',
                `@tailwindcss/oxide failed to enumerate sources: ${messageOf(error)}`
            )
        }
    }
}
