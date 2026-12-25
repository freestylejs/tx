import {
    type PackageTokenNames,
    ThemePass,
    themeScope,
} from '@tailwind-x/compiler'
import {
    type CatalogueSummary,
    compareUtf8,
    type TailwindHost,
    type ThemeCss,
    type ThemeProjection,
    type ThemeSurface,
} from '@tailwind-x/model'
import { FactTable } from '../knowledge/fact_table.ts'
import { StateView } from '../knowledge/state_view.ts'
import type { KnowledgeStore } from '../store/knowledge_store.ts'
import { ProjectionHints } from '../store/projection_hint.ts'
import { EntryPackages } from '../packages/entry_packages.ts'
import { ArbitraryForms } from './arbitrary_forms.ts'
import { type Analyzed, EntryAnalysis } from './entry_analysis.ts'
import { compileEntry, type Prepared } from './entry_compile.ts'
import type { EntryAttempt } from './attempt_inputs.ts'
import { EntryFiles } from './entry_files.ts'
import type { EntryRevision, EntrySpec } from './entry_revision.ts'
import { isNotLoaded } from './host_errors.ts'
import { KeptReads } from './kept_reads.ts'
import type { ModuleGraph } from './module_graph.ts'
import type { FileChange } from './run_ledger.ts'
import { round, StageClock } from './stage_clock.ts'
import {
    type Knowledge,
    type LoadedState,
    StateLoader,
} from './state_loader.ts'
import { namespaceDiagnostics } from './theme_conflicts.ts'

export type { EntryRevision, EntrySpec } from './entry_revision.ts'

/** One entry: load state → Level 1 ∥ analyze files → theme pass (reload on a changed Tailwind projection) → Level 2
 * → compile → candidate union → Tailwind CSS. The host holds one loaded state; entries run one after another. */
export class EntryPipeline {
    readonly #root: string
    readonly #host: TailwindHost
    readonly #graph: ModuleGraph
    readonly #facts: FactTable
    readonly #files: EntryFiles
    readonly #loader: StateLoader
    readonly #packages: EntryPackages
    readonly #hints: ProjectionHints
    readonly #arbitrary: ArbitraryForms
    /** Listings and texts kept between runs (architecture §8, the edit row). */
    readonly #kept = new KeptReads()
    /** How many file event batches arrived, and the count each entry's last run started at. */
    #batches = 0
    readonly #ranAt = new Map<string, number>()

    /** The loaded state and its knowledge, kept until a file its load read changes. */
    #loaded: LoadedState | null = null
    /** The candidates the host's retained compiler holds; it only adds, so a removal resets it. */
    #built: ReadonlySet<string> | null = null
    /** Each entry's last projection CSS: a reload starts from it, so an unchanged theme loads once (a cold start: the hint). */
    readonly #themes = new Map<string, ThemeCss | null>()
    /** The last prefix that settled, until a file changes or the state goes: `knowledge()` answers from it. */
    #settled: Prepared | null = null
    /** The clock of the run in progress: the host's knowledge, built on a fact miss, notes its time there. */
    #clock = new StageClock()

    /**
     * @param overlay a proposal's bytes by absolute path: every read of a source or CSS-entry file goes
     *   through it; existence, listing and resolution read the disk.
     */
    constructor(
        root: string,
        host: TailwindHost,
        graph: ModuleGraph,
        store: KnowledgeStore,
        overlay: ReadonlyMap<string, string>,
        entries: readonly EntrySpec[]
    ) {
        this.#root = root
        this.#host = host
        this.#graph = graph
        // A miss asks the host, which first needs the loaded state's knowledge when Level 2 came from the store.
        this.#facts = new FactTable({
            facts: async (candidates, options) => {
                await this.#loaded?.source.ensureHost(this.#clock)
                return host.facts(candidates, options)
            },
        })
        this.#files = new EntryFiles(root, host, overlay, this.#kept)
        this.#loader = new StateLoader(
            root,
            host,
            store,
            this.#files,
            new EntryAnalysis(root, graph, this.#files, entries),
            this.#kept
        )
        this.#packages = new EntryPackages(root)
        this.#hints = new ProjectionHints(root, store)
        this.#arbitrary = new ArbitraryForms(host)
    }

    /**
     * Forgets the loaded state, and every listing and text kept, when a changed file is one its load read (the
     * entry CSS, an `@import`, a plugin, a config, the Tailwind package; `LoadedReads`): the next run reloads it, and the host
     * respawns when what it executed changed (architecture §4.5, §6). A source text edit keeps the state (§8, the edit grain),
     * and drops only what the events can change (`KeptReads`); a theme edit in one is settled by the theme pass.
     */
    invalidate(changes: readonly FileChange[]): void {
        if (changes.length === 0) return
        this.#batches += 1
        this.#settled = null
        const loaded = this.#loaded
        if (loaded?.changedBy.concerns(changes)) {
            this.#forget()
            this.#kept.clear()
        } else this.#kept.invalidate(changes)
    }

    /** The entry whose state is loaded, which `knowledge()` settles without loading a state again; `null` for none. */
    get heldEntry(): string | null {
        return this.#loaded?.entry ?? null
    }

    /** Forgets the loaded state and every read kept: after a failed run the host may have respawned without it. */
    reset(): void {
        this.#forget()
        this.#kept.clear()
    }

    /** An explicit full run reads current files, including entries the last event-driven run skipped. */
    beginFullRun(): void {
        this.#graph.invalidate()
        this.#kept.clear()
    }

    #forget(): void {
        this.#loaded = null
        this.#built = null
        this.#settled = null
    }

    /** Settles an entry's state, knowledge and theme projection for prepare and host queries. */
    async knowledge(
        spec: EntrySpec,
        clock: StageClock
    ): Promise<{
        summary: CatalogueSummary
        view: StateView
        surface: ThemeSurface
        projection: ThemeProjection
        packageTokens: readonly PackageTokenNames[]
    }> {
        this.#clock = clock
        const settled = this.#settled
        const prepared =
            settled !== null &&
            settled.loaded === this.#loaded &&
            settled.loaded.entry === spec.id
                ? settled
                : await this.#prepare(spec, clock)
        await this.#persist(spec, prepared.loaded, clock)
        const { summary, view, surface } = prepared.knowledge
        return {
            summary,
            view,
            surface,
            projection: prepared.projection,
            packageTokens: prepared.packages.themes.names(),
        }
    }

    /**
     * The host's facts for `candidates` under the entry state `knowledge()` settled last, which the host holds: its
     * knowledge is built first when Level 2 came from the store (typegen's probes, architecture §8).
     */
    async hostFacts(
        candidates: readonly string[],
        clock: StageClock,
        options?: Parameters<TailwindHost['facts']>[1]
    ) {
        await this.#loaded?.source.ensureHost(clock)
        return this.#host.facts(candidates, options)
    }

    /**
     * The entry CSS (its theme projection appended) built for exactly `candidates` under the entry's settled state, by a
     * fresh compile (a package's foundation and module CSS); `inline: false` leaves `@source inline()` out.
     */
    async cssOf(
        spec: EntrySpec,
        candidates: readonly string[],
        inline: boolean,
        clock: StageClock
    ): Promise<string> {
        await this.knowledge(spec, clock)
        const sorted = [...new Set(candidates)].sort(compareUtf8)
        return (await this.#host.buildExact(sorted, inline)).result.css
    }

    /** The child compiles and checks the original CSS graph; the session only settles its state and forwards. */
    async authoredCssOf(
        spec: EntrySpec,
        foundation: string,
        clock: StageClock
    ) {
        await this.knowledge(spec, clock)
        return (await this.#host.authoredCss(foundation)).result
    }

    /** How Tailwind parses and prints `candidates` under the entry state `knowledge()` settled last (a candidate query). */
    candidateForms(candidates: readonly string[]) {
        return this.#host.candidateForms(candidates)
    }

    /** The reads of the state the host holds now, as it recorded them (a candidate query's check of what answered). */
    stateReads() {
        return this.#host.stateReads()
    }

    /** Warms stored knowledge and a standby host between edits, unless the loaded state has gone. */
    async warm(clock: StageClock): Promise<void> {
        const loaded = this.#loaded
        if (loaded === null) return
        try {
            if (!loaded.source.hostKnows)
                await clock.stage(`${loaded.entry}: host knowledge`, () =>
                    loaded.source.ensureHost(clock)
                )
        } catch (error) {
            if (!isNotLoaded(error)) throw error
            this.reset()
            return
        }
        await loaded.source.standby()
    }

    /** Runs one entry; a host that respawned since the state loaded answers `not-loaded`, and the state loads again, once. */
    async runReloading(
        spec: EntrySpec,
        clock: StageClock,
        attempt?: EntryAttempt
    ): Promise<EntryRevision> {
        try {
            return await this.run(spec, clock, attempt)
        } catch (error) {
            if (!isNotLoaded(error)) throw error
            this.reset()
            return await this.run(spec, clock, attempt)
        }
    }

    async run(
        spec: EntrySpec,
        clock: StageClock,
        attempt?: EntryAttempt
    ): Promise<EntryRevision> {
        const id = spec.id
        this.#clock = clock
        const prepared = await this.#prepare(spec, clock, attempt)
        const { loaded, knowledge, analyzed, projection } = prepared
        const { modules } = analyzed
        const program = await clock.stage(`${id}: compile`, () =>
            compileEntry(
                spec,
                prepared,
                {
                    root: this.#root,
                    facts: this.#facts,
                    arbitrary: this.#arbitrary,
                },
                clock
            )
        )
        const candidates = await clock.stage(`${id}: scan`, async () => {
            const scan = this.#files.scanInput(
                modules,
                analyzed.texts,
                program.files,
                analyzed.others,
                analyzed.scanOnly
            )
            const reply = await this.#host.scan(
                this.#root,
                scan.files,
                scan.contents
            )
            const union = new Set([
                ...program.candidates,
                ...reply.result.candidates,
                ...spec.cssCandidates,
                ...prepared.packages.candidates,
            ])
            clock.note('candidates', union.size)
            return [...union].sort(compareUtf8)
        })
        const css = await clock.stage(`${id}: css`, async () => {
            const kept = new Set(candidates)
            if (
                this.#built !== null &&
                [...this.#built].some((candidate) => !kept.has(candidate))
            ) {
                await this.#host.reset()
                clock.note('reset', 'a candidate was removed')
            }
            const reply = await this.#host.build(candidates)
            this.#built = kept
            clock.note('host ms', round(reply.computeMs))
            return reply.result.css
        })
        await this.#persist(spec, loaded, clock)
        return {
            spec,
            tailwind: { version: loaded.version },
            summary: knowledge.summary,
            program,
            projection,
            themes: prepared.themes,
            surface: knowledge.surface,
            texts: analyzed.texts,
            modules,
            links: analyzed.links,
            routing: analyzed.routing,
            candidates,
            inputs: new Set([
                ...analyzed.texts.keys(),
                ...analyzed.others,
                ...analyzed.metadata.flatMap((read) => read.names),
                ...loaded.reads,
                ...prepared.packages.files,
            ]),
            reads: loaded.readEntries,
            resolutionReads: analyzed.metadata,
            sources: loaded.sources,
            others: [...analyzed.others, ...analyzed.scanOnly.keys()],
            css,
            diagnostics: [
                ...loaded.cssDiagnostics,
                ...knowledge.diagnostics,
                ...prepared.themeDiagnostics,
                ...program.diagnostics,
                ...prepared.packages.diagnostics,
                ...prepared.packages.verify(this.#facts, {
                    prefix: knowledge.summary.prefix,
                    declared: knowledge.declared,
                }),
            ],
            linked: {
                packages: prepared.packages.packages.map(
                    ({ name, version, root, indexFile }) => ({
                        name,
                        version,
                        root,
                        index: indexFile,
                    })
                ),
                files: prepared.packages.files,
                tokens: prepared.packages.themes.names(),
            },
        }
    }

    /** Settles the state, analysis and theme; a changed Tailwind projection reloads the state, values alone do not. */
    async #prepare(
        spec: EntrySpec,
        clock: StageClock,
        attempt?: EntryAttempt
    ): Promise<Prepared> {
        const id = spec.id
        // An entry's run that follows file events keeps the reads they cannot change; any other reads everything again.
        const ran = this.#ranAt.get(id)
        this.#ranAt.set(id, this.#batches)
        this.#kept.begin(ran !== undefined && ran < this.#batches)
        if (this.#loaded?.entry !== id) this.#forget()
        let loaded = this.#loaded
        let analyzed: Analyzed | null = null
        if (loaded === null) {
            const last = this.#themes.get(id)
            const hint = await this.#hint(spec, last === undefined)
            ;({ loaded, analyzed } = await this.#load(
                spec,
                last === undefined ? hint : last,
                clock,
                true,
                attempt
            ))
        } else attempt?.loaded(loaded.readEntries, loaded.sources)
        const sources = loaded.sources
        analyzed ??= await clock.stage(`${id}: analyze`, () =>
            this.#loader.analyze(spec, sources, clock, undefined, attempt)
        )
        const packages = await this.#packages.prepare(
            spec.packages,
            spec.trust,
            analyzed,
            (files) => this.#files.read(files)
        )
        attempt?.packages(packages)
        const packageName = await this.#files.packageName()
        const surface = loaded.source.surface
        const { projection, themes, diagnostics } = await clock.stage(
            `${id}: theme`,
            () => {
                const result = new ThemePass({
                    entry: id,
                    modules: analyzed.modules,
                    links: analyzed.links,
                    foreign: analyzed.ownership,
                    surface,
                    scope: themeScope(packageName, id),
                    root: this.#root,
                    packages: packages.themes,
                    ...(spec.theme === undefined
                        ? {}
                        : { locator: spec.theme }),
                }).project()
                clock.note('tokens', result.projection.tokens.length)
                return Promise.resolve(result)
            }
        )
        const theme = themeCss(projection)
        if (theme?.tailwind !== loaded.theme?.tailwind) {
            clock.note('theme', 'reload')
            this.#forget()
            loaded = (await this.#load(spec, theme, clock, false, attempt))
                .loaded
        } else if (theme !== null && theme.values !== loaded.theme?.values) {
            await clock.stage(`${id}: theme values`, async () => {
                const reply = await this.#host.themeValues(theme.values)
                clock.note('host ms', round(reply.computeMs))
            })
            loaded.theme = theme
            // The host dropped its retained compiler: the next build compiles every candidate again.
            this.#built = null
        }
        this.#themes.set(id, theme)
        const knowledge =
            loaded.knowledge ?? (await this.#levelTwo(id, loaded, clock))
        this.#settled = {
            loaded,
            knowledge,
            analyzed,
            packages,
            projection,
            themes,
            themeDiagnostics: diagnostics,
            packageName,
        }
        return this.#settled
    }

    /**
     * The entry stylesheet's bytes, noted as the key of its projection hint; with `read` (a cold start), the hint the store
     * holds under them (architecture §7), else `null`. A stylesheet that cannot be read has none: the load reports it.
     */
    async #hint(spec: EntrySpec, read: boolean): Promise<ThemeCss | null> {
        const css = await this.#files.read([spec.css]).then(
            (texts) => texts.get(spec.css)!,
            () => null
        )
        return this.#hints.loaded(spec, css, read)
    }

    /** Stores what the run learned and a changed projection hint, as a stage of its own when there is any. */
    async #persist(
        spec: EntrySpec,
        loaded: LoadedState,
        clock: StageClock
    ): Promise<void> {
        const theme = this.#themes.get(spec.id) ?? null
        const hint = this.#hints.pending(spec, theme)
        const learned = loaded.source.pending(this.#facts)
        if (!hint && !learned) return
        await clock.stage(`${spec.id}: store`, async () => {
            if (hint) await this.#hints.write(spec, theme)
            if (!learned) return
            const stored = await loaded.source.persist(this.#facts)
            clock.note('stored', stored ? 'written' : 'reads changed')
        })
    }

    /** Loads the entry's state (`StateLoader`); the host's retained compiler then holds no candidate. */
    async #load(
        spec: EntrySpec,
        theme: ThemeCss | null,
        clock: StageClock,
        analyze = false,
        attempt?: EntryAttempt
    ): Promise<{ loaded: LoadedState; analyzed: Analyzed | null }> {
        const result = await this.#loader.load(
            spec,
            theme,
            clock,
            analyze,
            attempt
        )
        this.#loaded = result.loaded
        this.#built = null
        return result
    }

    /**
     * Level 2 over Level 1 for the loaded state, which holds the entry's projection: stored or the host's. Its stored
     * facts seed the fact table, so a stored build asks the host for none it has asked before.
     */
    async #levelTwo(
        id: string,
        loaded: LoadedState,
        clock: StageClock
    ): Promise<Knowledge> {
        return clock.stage(`${id}: knowledge`, async () => {
            const { reply, facts } = await loaded.source.levelTwo(clock)
            const { summary, surface } = reply
            clock.note('classes', summary.classes.length)
            this.#facts.seed(summary.digest, facts)
            if (facts !== undefined)
                clock.note('stored facts', Object.keys(facts.answers).length)
            const knowledge = {
                summary,
                surface,
                view: new StateView(summary, surface),
                diagnostics: namespaceDiagnostics(id, reply.namespaceChanges),
                declared: reply.declared,
            }
            loaded.knowledge = knowledge
            return knowledge
        })
    }
}

/** The CSS a projection appends to the entry, `null` for a tokenless entry (nothing appended). */
function themeCss(projection: ThemeProjection): ThemeCss | null {
    return projection.tailwind === '' && projection.values === ''
        ? null
        : { tailwind: projection.tailwind, values: projection.values }
}
