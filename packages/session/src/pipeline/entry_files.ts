import fs from 'node:fs/promises'
import path from 'node:path'
import type { ModuleAnalysis, Range } from '@tailwind-x/frontend'
import {
    compareUtf8,
    type EntrySource,
    type ScanContent,
    type SourceEntry,
    type TailwindHost,
    type ThemeCss,
    TxError,
} from '@tailwind-x/model'
import { SourceFiles } from '../project/source_files.ts'
import { ProviderSources } from '../project/provider_sources.ts'
import type { EntrySpec } from './entry_pipeline.ts'
import type { KeptReads } from './kept_reads.ts'
import { scanText } from './scan_text.ts'

const extension = (file: string): string => path.extname(file).slice(1)

/**
 * An entry's files as one run reads them: which files it has (its `include` minus `exclude`, and what its CSS
 * `@source` adds as Oxide enumerates them), their texts, the stylesheet the host loads and what Oxide scans. A
 * proposal's overlay replaces the bytes of the files it names; existence, listing and resolution read
 * the disk. With `kept`, texts are checked between runs and listings shared within each run; without, every call reads.
 */
export class EntryFiles {
    readonly #root: string
    readonly #host: TailwindHost
    readonly #overlay: ReadonlyMap<string, string>
    readonly #files: SourceFiles
    readonly #kept: KeptReads | null
    /** Per entry, whether its configuration selects a file: a function of the path and the entry's patterns alone. */
    readonly #membership = new WeakMap<EntrySpec, Map<string, boolean>>()

    constructor(
        root: string,
        host: TailwindHost,
        overlay: ReadonlyMap<string, string>,
        kept: KeptReads | null = null
    ) {
        this.#root = root
        this.#host = host
        this.#overlay = overlay
        this.#files = new SourceFiles(root)
        this.#kept = kept
    }

    /** The entry's files, absolute and sorted: its own and every file its CSS `@source` adds (inside the root, TX0004). */
    async list(
        spec: EntrySpec,
        sources: readonly SourceEntry[]
    ): Promise<string[]> {
        const [own, added] = await Promise.all([
            this.own(spec),
            this.#added(spec, sources),
        ])
        return [...new Set([...own, ...added])].sort(compareUtf8)
    }

    /**
     * Sends the host request for the files `sources` add now, so it goes before any later request; `list` then uses its
     * answer. Without kept reads `list` asks then.
     */
    prefetch(spec: EntrySpec, sources: readonly SourceEntry[]): void {
        if (this.#kept !== null)
            this.#added(spec, sources).catch(() => {
                // `list` meets the same failure and reports it.
            })
    }

    /** The entry's own files: a host's explicit files, else its `include` minus `exclude`, absolute and sorted. */
    own(spec: EntrySpec): Promise<readonly string[]> {
        return this.#keep(
            `own\u0000${spec.id}\u0000${JSON.stringify([spec.files ?? null, spec.sources, spec.exclude])}`,
            async () =>
                spec.files ??
                this.#files.match(
                    spec.sources,
                    spec.exclude,
                    `entries.${spec.id}`
                )
        )
    }

    /** The files the entry's CSS `@source` adds (and Tailwind's automatic detection, when the entry asks for it). */
    #added(
        spec: EntrySpec,
        sources: readonly SourceEntry[]
    ): Promise<readonly string[]> {
        if (sources.length === 0 && !spec.tailwindAutoSource)
            return Promise.resolve([])
        return this.#keep(
            `added\u0000${spec.id}\u0000${spec.tailwindAutoSource}\u0000${JSON.stringify(sources)}`,
            async () => {
                const reply = await this.#host.files(
                    this.#root,
                    new ProviderSources(sources).entries,
                    spec.tailwindAutoSource
                )
                for (const file of reply.result.files) this.#assertInside(file)
                return reply.result.files
            }
        )
    }

    /** The texts of `files`, by path, in their order: the overlay's bytes where it has them. */
    async read(files: readonly string[]): Promise<Map<string, string>> {
        const disk = files.filter((file) => !this.#overlay.has(file))
        const texts =
            this.#kept === null
                ? new Map(
                      await Promise.all(
                          disk.map(
                              async (file) =>
                                  [
                                      file,
                                      await fs.readFile(file, 'utf8'),
                                  ] as const
                          )
                      )
                  )
                : await this.#kept.read(disk)
        return new Map(
            files.map((file) => [
                file,
                this.#overlay.get(file) ?? texts.get(file)!,
            ])
        )
    }

    /** Membership facts for known files, including unselected entries; no unrelated file is opened. */
    configured(
        files: readonly string[],
        entries: readonly EntrySpec[]
    ): ReadonlyMap<string, ReadonlySet<string>> {
        return new Map(
            entries.map((entry) => [
                entry.id,
                new Set(files.filter((file) => this.#selects(entry, file))),
            ])
        )
    }

    #selects(entry: EntrySpec, file: string): boolean {
        let known = this.#membership.get(entry)
        if (known === undefined) {
            known = new Map()
            this.#membership.set(entry, known)
        }
        let selected = known.get(file)
        if (selected === undefined) {
            selected =
                entry.files === undefined
                    ? this.#files.selects(file, entry.sources, entry.exclude)
                    : entry.files.includes(file)
            known.set(file, selected)
        }
        return selected
    }

    #keep(
        key: string,
        list: () => Promise<readonly string[]>
    ): Promise<readonly string[]> {
        return this.#kept === null ? list() : this.#kept.listing(key, list)
    }

    /** The entry stylesheet as the host loads it, with `theme` appended and the overlay's bytes as its `text`. */
    stylesheet(css: string, theme: ThemeCss | null): EntrySource {
        const text = this.#overlay.get(css)
        return {
            kind: 'file',
            path: css,
            ...(theme === null ? {} : { theme }),
            ...(text === undefined ? {} : { text }),
        }
    }

    /**
     * What Oxide scans for a run: the other files it reads itself, and as contents each module's scan text (its text
     * with the style expressions the compile owns blanked, `scanText`) and each overlaid other file's bytes.
     */
    scanInput(
        modules: ReadonlyMap<string, ModuleAnalysis>,
        texts: ReadonlyMap<string, string>,
        compiled: ReadonlyMap<string, { readonly owned: readonly Range[] }>,
        others: readonly string[],
        scanOnly: ReadonlyMap<string, string>
    ): { files: string[]; contents: ScanContent[] } {
        return {
            files: others.filter((file) => !this.#overlay.has(file)),
            contents: [
                ...[...modules].map(([file, analysis]) => ({
                    content: scanText(
                        analysis,
                        texts.get(file),
                        compiled.get(file)?.owned
                    ),
                    extension: extension(file),
                })),
                ...[...scanOnly].map(([file, content]) => ({
                    content,
                    extension: extension(file),
                })),
                ...others
                    .filter((file) => this.#overlay.has(file))
                    .map((file) => ({
                        content: this.#overlay.get(file)!,
                        extension: extension(file),
                    })),
            ],
        }
    }

    /** The project's package name (the variables' namespace, styling guide "Dynamic values"), or `null`. */
    async packageName(): Promise<string | null> {
        try {
            const manifest: unknown = JSON.parse(
                await fs.readFile(path.join(this.#root, 'package.json'), 'utf8')
            )
            const name = (manifest as { name?: unknown } | null)?.name
            return typeof name === 'string' ? name : null
        } catch {
            return null
        }
    }

    /** Every file `@source` adds stays inside the project root (TX0004). */
    #assertInside(file: string): void {
        const relative = path.relative(this.#root, file)
        if (!relative.startsWith('..') && !path.isAbsolute(relative)) return
        throw new TxError(
            'TX0004',
            `@source adds ${file}, which is outside the project root ${this.#root}`,
            {
                suggestedResolution:
                    'Point @source inside the project; build another package with tx package and link it in packages.',
            }
        )
    }
}
