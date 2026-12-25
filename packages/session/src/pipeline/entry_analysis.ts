import path from 'node:path'
import { EntryOwnership, type ModuleLinks } from '@tailwind-x/compiler'
import type { ModuleAnalysis } from '@tailwind-x/frontend'
import type { SourceEntry } from '@tailwind-x/model'
import { isModuleFile } from '../project/source_files.ts'
import type { EntryFiles } from './entry_files.ts'
import type { EntryAttempt } from './attempt_inputs.ts'
import type { EntrySpec } from './entry_revision.ts'
import { VanishedFile } from './kept_reads.ts'
import type { ModuleGraph, ObservedResolutionRead } from './module_graph.ts'

export interface Analyzed {
    readonly modules: ReadonlyMap<string, ModuleAnalysis>
    readonly links: ModuleLinks
    readonly paths: ModuleLinks
    readonly others: readonly string[]
    /** All admitted or ownership-discovery bytes: every one is an invalidation input. */
    readonly texts: ReadonlyMap<string, string>
    /** Admitted foreign modules are scanned as written, but never used for package discovery. */
    readonly scanOnly: ReadonlyMap<string, string>
    readonly ownership: EntryOwnership
    readonly asked: number
    readonly metadata: readonly ObservedResolutionRead[]
    readonly routing: {
        readonly files: readonly string[]
        readonly modules: ReadonlyMap<string, ModuleAnalysis>
        readonly paths: ModuleLinks
    }
}

/** Every module reached from some texts: their analyses, texts and resolved imports. */
interface Closure {
    readonly all: Map<string, ModuleAnalysis>
    readonly texts: Map<string, string>
    readonly paths: ModuleLinks
    readonly asked: number
    readonly metadata: readonly ObservedResolutionRead[]
}

/**
 * Acquires source and ownership inputs through the same reader, analyzer and resolver. It needs nothing of the loaded
 * state but its sources, so a load runs it while the user-code host builds Level 1 (architecture §3.2); the entry's own files
 * need not even those, so `warm` reads, analyzes and links them while the state loads.
 */
export class EntryAnalysis {
    readonly #root: string
    readonly #graph: ModuleGraph
    readonly #files: EntryFiles
    readonly #entries: readonly EntrySpec[]
    /** The last successful admission per entry; a missed file-set event can change cached resolutions too. */
    readonly #listed = new Map<string, ReadonlySet<string>>()

    constructor(
        root: string,
        graph: ModuleGraph,
        files: EntryFiles,
        entries: readonly EntrySpec[]
    ) {
        this.#root = root
        this.#graph = graph
        this.#files = files
        this.#entries = entries
    }

    /**
     * The work of `of` that needs nothing of the loaded state: the entry's own files listed, read, analyzed and linked
     * through the same reader, analyzer and resolver, so `of` then finds all of it done. It reports nothing: what fails
     * here fails `of` again, in its turn.
     */
    async warm(spec: EntrySpec, attempt?: EntryAttempt): Promise<void> {
        try {
            const own = await this.#files.own(spec)
            attempt?.files(own)
            await this.#closure(
                await this.#files.read(own.filter(isModuleFile)),
                attempt
            )
        } catch {
            // `of` meets the same failure and reports it.
        }
    }

    /**
     * The entry's analyzed modules and ownership. `warmed` settles once `warm` is done: the listing goes first (the
     * files `@source` adds are a host request, sent before Level 1's), then `of` uses what `warm` read, analyzed and
     * resolved. A kept text whose file is gone (a missed `unlink`) lists and resolves again, once.
     */
    async of(
        spec: EntrySpec,
        sources: readonly SourceEntry[],
        warmed: Promise<void> = Promise.resolve(),
        attempt?: EntryAttempt
    ): Promise<Analyzed> {
        try {
            return await this.#of(spec, sources, warmed, attempt)
        } catch (error) {
            if (!(error instanceof VanishedFile)) throw error
            this.#graph.invalidate()
            return await this.#of(spec, sources, warmed, attempt)
        }
    }

    async #of(
        spec: EntrySpec,
        sources: readonly SourceEntry[],
        warmed: Promise<void>,
        attempt?: EntryAttempt
    ): Promise<Analyzed> {
        this.#files.prefetch(spec, sources)
        await warmed
        const listed = await this.#files.list(spec, sources)
        attempt?.files(listed)
        const selected = new Set(listed)
        const prior = this.#listed.get(spec.id)
        if (
            prior !== undefined &&
            (prior.size !== selected.size ||
                [...selected].some((file) => !prior.has(file)))
        )
            this.#graph.invalidate()
        const admitted = listed.filter(isModuleFile)
        const { all, texts, paths, asked, metadata } = await this.#closure(
            await this.#files.read(admitted),
            attempt
        )
        const ownership = new EntryOwnership(
            spec.id,
            all,
            paths,
            this.#files.configured([...all.keys()], this.#entries)
        )
        const modules = new Map(
            admitted
                .filter((file) => ownership.allows(file))
                .map((file) => [file, all.get(file)!])
        )
        const scanOnly = new Map(
            admitted
                .filter((file) => !modules.has(file))
                .map((file) => [file, texts.get(file)!])
        )
        const links = new Map(
            [...modules].map(([file]) => [
                file,
                new Map(
                    [...(paths.get(file) ?? [])].map(([specifier, target]) => [
                        specifier,
                        target !== null &&
                        (modules.has(target) || !ownership.allows(target))
                            ? target
                            : null,
                    ])
                ),
            ])
        )
        this.#listed.set(spec.id, selected)
        return {
            modules,
            links,
            paths: new Map(
                [...modules.keys()].map((file) => [file, paths.get(file)!])
            ),
            others: listed.filter((file) => !isModuleFile(file)),
            texts,
            scanOnly,
            ownership,
            asked,
            metadata,
            routing: { files: listed, modules: all, paths },
        }
    }

    /** `texts` analyzed, linked, and every project module their imports reach read and analyzed in turn. */
    async #closure(
        texts: Map<string, string>,
        attempt?: EntryAttempt
    ): Promise<Closure> {
        const all = this.#graph.analyze(texts)
        let paths: ModuleLinks
        let metadata: readonly ObservedResolutionRead[] = []
        let asked = 0
        for (;;) {
            const linked = await this.#graph.link(all)
            paths = linked.paths
            metadata = linked.metadata
            attempt?.resolved(metadata)
            asked += linked.asked
            const missing = [
                ...new Set(
                    [...paths.values()].flatMap((edges) =>
                        [...edges.values()].filter(
                            (file): file is string =>
                                file !== null &&
                                this.#projectModule(file) &&
                                !all.has(file)
                        )
                    )
                ),
            ]
            if (missing.length === 0) break
            attempt?.files(missing)
            const next = await this.#files.read(missing)
            for (const [file, text] of next) texts.set(file, text)
            for (const [file, analysis] of this.#graph.analyze(next))
                all.set(file, analysis)
        }
        return { all, texts, paths, asked, metadata }
    }

    #projectModule(file: string): boolean {
        const relative = path.relative(this.#root, file)
        return (
            isModuleFile(file) &&
            relative !== '' &&
            relative !== '..' &&
            !relative.startsWith(`..${path.sep}`) &&
            !path.isAbsolute(relative) &&
            !relative.split(path.sep).includes('node_modules')
        )
    }
}
