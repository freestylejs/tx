import path from 'node:path'
import type {
    CatalogueSummary,
    ReadEntry,
    SourceEntry,
    TailwindHost,
    ThemeCss,
    ThemeSurface,
    TxDiagnostic,
} from '@tailwind-x/model'
import { FileReadSetCheck, type ReadSetCheck } from '@tailwind-x/tailwind'
import type { StateView } from '../knowledge/state_view.ts'
import type { KnowledgeStore } from '../store/knowledge_store.ts'
import type { Analyzed, EntryAnalysis } from './entry_analysis.ts'
import type { EntryAttempt } from './attempt_inputs.ts'
import type { EntryFiles } from './entry_files.ts'
import type { EntrySpec } from './entry_revision.ts'
import { FileIdentity } from './file_identity.ts'
import type { FileChange } from './run_ledger.ts'
import type { KeptReads } from './kept_reads.ts'
import type { StageClock } from './stage_clock.ts'
import { StateKnowledge } from './state_knowledge.ts'
import { conflictDiagnostics } from './theme_conflicts.ts'

/** Level 2 over a loaded state whose projection is settled. */
export interface Knowledge {
    readonly summary: CatalogueSummary
    /** The composed state's theme surface (post-load checks, types). */
    readonly surface: ThemeSurface
    readonly view: StateView
    /** TX1407 for the composed state. */
    readonly diagnostics: readonly TxDiagnostic[]
    /** The utility names the project registers differently from Level 1; `null` when not recorded. */
    readonly declared: readonly string[] | null
}

/**
 * What a loaded state read, for whether file events can have changed it: an event naming one of its files under any
 * name (`FileIdentity`: a symbolic link and its target are one file), or a project stylesheet it read from the disk
 * that has other bytes there now, also one saved while the state loaded. A stylesheet is read again by every load, so
 * the host keeps its caches across one and only this tells; a changed plugin or data file respawns the host, and the
 * state with it.
 */
export class LoadedReads {
    readonly #root: string
    readonly #identity: FileIdentity
    readonly #stylesheets: readonly ReadEntry[]
    readonly #check: ReadSetCheck

    constructor(
        root: string,
        files: Iterable<string>,
        entries: readonly ReadEntry[],
        given: ReadonlySet<string>,
        check: ReadSetCheck = new FileReadSetCheck(process.env, {
            everyRead: true,
        })
    ) {
        this.#root = root
        this.#identity = new FileIdentity(files)
        this.#check = check
        // `given`: stylesheets whose bytes were given in place of the disk's (a CSS override); only an event names
        // their change.
        this.#stylesheets = entries.filter(
            (entry) =>
                entry.kind === 'stylesheet' &&
                entry.scope === 'user' &&
                !given.has(path.resolve(root, entry.path))
        )
    }

    concerns(changes: readonly FileChange[]): boolean {
        return (
            changes.some(({ file }) => this.#identity.includes(file)) ||
            this.#moved(this.#stylesheets)
        )
    }

    #moved(entries: readonly ReadEntry[]): boolean {
        return (
            this.#check.firstChanged(this.#root, { entries, digest: '' }) !==
            null
        )
    }
}

/** An entry's loaded Tailwind state, as the session keeps it between text edits. */
export interface LoadedState {
    readonly entry: string
    readonly version: string
    readonly sources: readonly SourceEntry[]
    /** Every file the load read, absolute: a change to one of them (`changedBy`) reloads the state. */
    readonly reads: ReadonlySet<string>
    /** Whether file events can have changed what the load read (`LoadedReads`). */
    readonly changedBy: LoadedReads
    /** The load's read entries other than variables, as the host recorded them (path relative to the root, digest). */
    readonly readEntries: readonly ReadEntry[]
    /** The state's knowledge through the store: Level 1's theme surface, Level 2, the host's own knowledge. */
    readonly source: StateKnowledge
    /** The projection CSS the state holds, `null` for none; `themeValues` keeps its values current. */
    theme: ThemeCss | null
    /** TX1257 / TX1268: the project's stylesheets against the projection the state was loaded with. */
    readonly cssDiagnostics: readonly TxDiagnostic[]
    /** Level 2, computed once the state holds the entry's projection. */
    knowledge: Knowledge | null
}

/**
 * Loads an entry's state in the user-code host, then Level 1 of its Tailwind (architecture §3.2, the stage `level 1, analyze`):
 * on a first load the entry's files are analyzed in this process meanwhile, since each needs only the loaded state.
 */
export class StateLoader {
    readonly #root: string
    readonly #host: TailwindHost
    readonly #store: KnowledgeStore
    readonly #files: EntryFiles
    readonly #analysis: EntryAnalysis
    readonly #kept: KeptReads

    /** `kept` is the reads `files` keeps, counted in the analysis's notes. */
    constructor(
        root: string,
        host: TailwindHost,
        store: KnowledgeStore,
        files: EntryFiles,
        analysis: EntryAnalysis,
        kept: KeptReads
    ) {
        this.#root = root
        this.#host = host
        this.#store = store
        this.#files = files
        this.#analysis = analysis
        this.#kept = kept
    }

    /**
     * Loads the entry's state with `theme` appended, then Level 1 of its Tailwind in the user-code host. With `analyze`,
     * the entry's files are analyzed in this process meanwhile: each needs only the loaded state, and the entry's own
     * files need nothing of it, so their reads, analyses and resolutions run while the state loads (`warm`). Both
     * finish before either fails, and Level 1's failure is the one reported, as when they run in turn.
     */
    async load(
        spec: EntrySpec,
        theme: ThemeCss | null,
        clock: StageClock,
        analyze = false,
        attempt?: EntryAttempt
    ): Promise<{ loaded: LoadedState; analyzed: Analyzed | null }> {
        const id = spec.id
        const stylesheet = this.#files.stylesheet(spec.css, theme)
        const loading = clock.stage(`${id}: load state`, async () => {
            const reply = await this.#host.loadState(this.#root, stylesheet)
            clock.note('host ms', round(reply.computeMs))
            return reply.result
        })
        // Started once the load is asked for; it never rejects, and a failed load waits for it, so no work outlives the run.
        const warmed = analyze
            ? this.#analysis.warm(spec, attempt)
            : Promise.resolve()
        const state = await loading.catch(async (error: unknown) => {
            await warmed
            throw error
        })
        attempt?.loaded(state.stateReads.entries, state.sources)
        const [source, analyzed] = await clock.stage(
            analyze ? `${id}: level 1, analyze` : `${id}: level 1`,
            async () => {
                // The analysis starts first: its one host request (the `@source` files) is then not queued behind Level 1.
                const [analysis, opened] = await Promise.allSettled([
                    analyze
                        ? this.analyze(
                              spec,
                              state.sources,
                              clock,
                              warmed,
                              attempt
                          )
                        : null,
                    StateKnowledge.open({
                        root: this.#root,
                        host: this.#host,
                        store: this.#store,
                        state,
                        css: spec.css,
                        tailwind: theme?.tailwind ?? null,
                        clock,
                    }),
                ])
                if (opened.status === 'rejected') throw opened.reason
                if (analysis.status === 'rejected') throw analysis.reason
                return [opened.value, analysis.value] as const
            }
        )
        const reads = new Set([spec.css])
        const readEntries = state.stateReads.entries.filter(
            (entry) => entry.kind !== 'env'
        )
        for (const entry of readEntries)
            reads.add(path.resolve(this.#root, entry.path))
        const loaded: LoadedState = {
            entry: id,
            version: state.version,
            sources: state.sources,
            reads,
            changedBy: new LoadedReads(
                this.#root,
                reads,
                readEntries,
                new Set('text' in stylesheet ? [spec.css] : [])
            ),
            readEntries,
            source,
            theme,
            cssDiagnostics: conflictDiagnostics(id, state.themeConflicts),
            knowledge: null,
        }
        return { loaded, analyzed }
    }

    /**
     * The entry's files analyzed with their ownership (`EntryAnalysis`), noted on the current stage with the texts it
     * read from the disk (`read`: kept texts are not read again).
     */
    async analyze(
        spec: EntrySpec,
        sources: readonly SourceEntry[],
        clock: StageClock,
        warmed?: Promise<void>,
        attempt?: EntryAttempt
    ): Promise<Analyzed> {
        const before = this.#kept.diskReads
        const analyzed = await this.#analysis.of(spec, sources, warmed, attempt)
        clock.note('modules', analyzed.modules.size)
        clock.note('read', this.#kept.diskReads - before)
        clock.note('resolved', analyzed.asked)
        return analyzed
    }
}

const round = (ms: number): number => Math.round(ms * 10) / 10
