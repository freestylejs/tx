import path from 'node:path'
import {
    PackageContractExport,
    PortableThemeExport,
} from '@tailwind-x/compiler'
import type { ExportRecord, ImportRecord } from '@tailwind-x/frontend'
import {
    compareUtf8,
    isPackageIdentity,
    ownValue,
    type PackageStyleContract,
    type PortableThemes,
    type TailwindHost,
    type TxDiagnostic,
    TxError,
} from '@tailwind-x/model'
import type {
    EntryPipeline,
    EntryRevision,
    EntrySpec,
} from '../pipeline/entry_pipeline.ts'
import { scanText } from '../pipeline/scan_text.ts'
import { StageClock } from '../pipeline/stage_clock.ts'
import { residualOf } from '../transform/residual.ts'

/** The package a library is published as: `--name`/`--version`, else its package.json. */
export interface PackageIdentity {
    readonly name: string
    readonly version: string
}

/** One module of a committed entry, as both package targets need it. */
export interface PackageModuleSource {
    /** Relative to the project root, `/`-separated: the only name of the module in a package byte. */
    readonly moduleId: string
    /** Absolute, on the producer's machine; never written into a package. */
    readonly file: string
    /** Every class the module's emitted code applies (its handles' and the raw classes Tailwind takes), UTF-8 order. */
    readonly candidates: readonly string[]
    /** Each class a handle of the module lowers under a key, as `[key, class]`, UTF-8 order, no repeats. */
    readonly assignments: readonly (readonly [key: string, candidate: string])[]
    /** The residual: the facade import removed, the runtime import where the module takes one. TypeScript is kept. */
    readonly code: string
    readonly imports: readonly ImportRecord[]
    readonly exports: readonly ExportRecord[]
    readonly opaqueImports: boolean
    /** Each import specifier's project module (`moduleId`), or `null` when it leaves the project (another package). */
    readonly resolved: ReadonlyMap<string, string | null>
    readonly contracts: readonly PackageStyleContract[]
}

/** A committed entry, ready to package: both targets read only this. */
export interface PackageSource {
    readonly entryId: string
    readonly identity: PackageIdentity
    readonly prefix: string | null
    readonly tailwindVersion: string
    /** By `moduleId`, UTF-8 order. */
    readonly modules: readonly PackageModuleSource[]
    readonly themes: PortableThemes
    /** The entry's `cssCandidates`: classes a package does not ship unless a module applies them (TX1908). */
    readonly cssCandidates: readonly string[]
    /**
     * The entry CSS (its theme projection appended) built by Tailwind for exactly `candidates`, queued in the session.
     * The entry's `@source inline()` classes are the app's, not the package's: they are left out unless `inline`.
     */
    css(
        candidates: readonly string[],
        options?: { readonly inline?: boolean }
    ): Promise<string>
    /**
     * The entry's authored companion (library reference F), queued in the session: a fresh compile in the user-code
     * host of the original stylesheet graph with only generated sources reduced to definitions, built for no candidate,
     * its theme-variable reads given their `foundation` values as fallbacks; and the TX token variables it reads, each
     * a TX1601 at `tx package`. `foundation` is the entry built for no candidate.
     */
    authoredCss(
        foundation: string
    ): Promise<{ css: string; tokenReads: readonly string[] }>
}

/** Queues work after the session's earlier work. */
export type Enqueue = <T>(work: () => Promise<T>) => Promise<T>

/**
 * Builds the {@link PackageSource} of a committed entry. Nothing is prepared again: the modules, their residuals and
 * their evidence are the committed revision's (library reference B). Raw classes are attributed per module by
 * scanning each module's projection alone and keeping what Tailwind takes under the entry's state.
 */
export class PackageSources {
    readonly #root: string
    readonly #host: TailwindHost
    readonly #pipeline: EntryPipeline
    readonly #enqueue: Enqueue

    constructor(
        root: string,
        host: TailwindHost,
        pipeline: EntryPipeline,
        enqueue: Enqueue
    ) {
        this.#root = root
        this.#host = host
        this.#pipeline = pipeline
        this.#enqueue = enqueue
    }

    /** Runs in the session's queue: it scans and asks the host for facts under the entry's state. */
    async of(
        spec: EntrySpec,
        committed: EntryRevision,
        identity: PackageIdentity
    ): Promise<PackageSource> {
        if (!isPackageIdentity(identity.name, identity.version))
            throw new TxError(
                'TX1601',
                `${identity.name}@${identity.version} is not an npm package name and a SemVer version`,
                {
                    entryId: spec.id,
                    suggestedResolution:
                        'Set name and version in package.json, or pass --name and --version to tx package.',
                }
            )
        const files = [...committed.modules.keys()]
            .map((file) => ({ file, moduleId: this.#moduleId(file) }))
            .sort((a, b) => compareUtf8(a.moduleId, b.moduleId))
        const raw = await this.#rawClasses(
            spec,
            files.map(({ file }) => file),
            committed
        )
        const contracts = new PackageContractExport({
            modules: committed.modules,
            links: committed.links,
            root: this.#root,
        }).export()
        const exported = new PortableThemeExport({
            entry: spec.id,
            modules: committed.modules,
            links: committed.links,
            root: this.#root,
        }).export()
        if (exported.diagnostics.length > 0)
            throw TxError.of(
                exported.diagnostics as [TxDiagnostic, ...TxDiagnostic[]]
            )
        const ids = new Map(files.map(({ file, moduleId }) => [file, moduleId]))
        return {
            entryId: spec.id,
            identity,
            prefix: committed.summary.prefix,
            tailwindVersion: committed.tailwind.version,
            modules: files.map(({ file, moduleId }) =>
                this.#module(
                    committed,
                    file,
                    moduleId,
                    raw.get(file) ?? [],
                    ids,
                    contracts
                )
            ),
            themes: exported.themes,
            cssCandidates: [...spec.cssCandidates].sort(compareUtf8),
            css: (candidates, options) =>
                this.#enqueue(() =>
                    this.#pipeline.cssOf(
                        spec,
                        candidates,
                        options?.inline ?? false,
                        new StageClock()
                    )
                ),
            authoredCss: (foundation) =>
                this.#enqueue(() =>
                    this.#pipeline.authoredCssOf(
                        spec,
                        foundation,
                        new StageClock()
                    )
                ),
        }
    }

    #module(
        committed: EntryRevision,
        file: string,
        moduleId: string,
        raw: readonly string[],
        ids: ReadonlyMap<string, string>,
        contracts: ReadonlyMap<string, readonly PackageStyleContract[]>
    ): PackageModuleSource {
        const analysis = committed.modules.get(file)!
        const program = committed.program.files.get(file)
        const rows = program?.evidence ?? []
        // What the module declares (its rows) and what its residual carries: a module that folds another module's
        // style ships those classes itself.
        const assignments = new Map<string, readonly [string, string]>()
        for (const [key, candidate] of [
            ...rows.flatMap((row) =>
                row.key === null ? [] : [[row.key, row.candidate] as const]
            ),
            ...(program?.assignments ?? []),
        ])
            assignments.set(`${key}\n${candidate}`, [key, candidate])
        const resolved = new Map<string, string | null>()
        for (const [specifier, target] of committed.links.get(file) ?? [])
            resolved.set(
                specifier,
                target === null ? null : (ids.get(target) ?? null)
            )
        return {
            moduleId,
            file,
            candidates: [
                ...new Set([
                    ...rows.map((row) => row.candidate),
                    ...(program?.classes ?? []),
                    ...raw,
                ]),
            ].sort(compareUtf8),
            assignments: [...assignments.values()].sort(
                (a, b) => compareUtf8(a[0], b[0]) || compareUtf8(a[1], b[1])
            ),
            code: program
                ? residualOf(file, committed.texts.get(file)!, program).code
                : committed.texts.get(file)!,
            imports: analysis.imports,
            exports: analysis.exports,
            opaqueImports: analysis.opaqueImports,
            resolved,
            contracts: contracts.get(moduleId) ?? [],
        }
    }

    /** Each module's raw classes: Oxide over its scan text alone, kept when Tailwind takes them under the entry state. */
    async #rawClasses(
        spec: EntrySpec,
        files: readonly string[],
        committed: EntryRevision
    ): Promise<Map<string, string[]>> {
        const scanned = new Map<string, readonly string[]>()
        for (const file of files) {
            const analysis = committed.modules.get(file)!
            const reply = await this.#host.scan(
                this.#root,
                [],
                [
                    {
                        content: scanText(
                            analysis,
                            committed.texts.get(file),
                            committed.program.files.get(file)?.owned
                        ),
                        extension: path.extname(file).slice(1),
                    },
                ]
            )
            scanned.set(file, reply.result.candidates)
        }
        const all = [...new Set([...scanned.values()].flat())].sort(compareUtf8)
        if (all.length === 0) return new Map()
        const clock = new StageClock()
        await this.#pipeline.knowledge(spec, clock)
        const answers = (await this.#pipeline.hostFacts(all, clock)).result
            .answers
        const taken = new Set(
            all.filter((candidate) => ownValue(answers, candidate)?.ok === true)
        )
        return new Map(
            [...scanned].map(([file, candidates]) => [
                file,
                candidates.filter((candidate) => taken.has(candidate)),
            ])
        )
    }

    #moduleId(file: string): string {
        const relative = path.relative(this.#root, file)
        if (relative.startsWith('..') || path.isAbsolute(relative))
            throw new TxError(
                'TX0004',
                `the module ${file} is outside the project root ${this.#root}`
            )
        return relative.split(path.sep).join('/')
    }
}
