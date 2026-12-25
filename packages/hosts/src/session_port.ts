import type { TxDiagnostic } from '@tailwind-x/model'
import type { FileChange, StoreMode, TxWatchPlan } from '@tailwind-x/session'
import type { LinkedPackage } from './library_css.ts'

/** One entry of a committed revision, as hosts read it. */
export interface HostEntryRevision {
    readonly spec: {
        readonly id: string
        readonly css: string
        /** The configured CSS output, absolute. */
        readonly output: string
    }
    readonly texts: ReadonlyMap<string, string>
    /** Every file the entry's run read: its modules, CSS and Tailwind dependencies. */
    readonly inputs: ReadonlySet<string>
    /** Each module's resolved imports (specifier → project file, `null` outside the project). */
    readonly links: ReadonlyMap<string, ReadonlyMap<string, string | null>>
    /** Every candidate the entry's CSS was built for. */
    readonly candidates: readonly string[]
    /** The entry's CSS: what a host serves once the revision is committed. */
    readonly css: string
    /** The Tailwind the entry was built with. */
    readonly tailwind: { readonly version: string }
    /** The linked packages this entry committed, including the versions used by the host's CSS decisions. */
    readonly linked: { readonly packages: readonly LinkedPackage[] }
    readonly diagnostics: readonly TxDiagnostic[]
    readonly program: {
        readonly files: ReadonlyMap<
            string,
            {
                readonly edits: readonly unknown[]
                readonly runtime: readonly string[]
            }
        >
    }
}

/**
 * What a host needs of the session (architecture §5: hosts keep host-native state
 * only). The real implementation is `Session`; unit tests inject a fake.
 */
export interface HostSessionRevision {
    readonly entries: ReadonlyMap<string, HostEntryRevision>
    /** The revision's diagnostics besides its entries'. */
    readonly diagnostics: readonly TxDiagnostic[]
    /** The stages of the run that built it, and its wall time. */
    readonly stages: readonly HostStageTiming[]
    readonly wallMs: number
}

/** A stage of the session's work as it closes, with its duration and notes. */
export interface HostStageTiming {
    readonly stage: string
    readonly ms: number
    readonly notes: Readonly<Record<string, number | string>>
}

/** A residual as a host serves it: the code and the V3 map back to the file. */
export interface HostResidual {
    readonly code: string
    readonly map: {
        readonly version: 3
        readonly file: string
        readonly sources: readonly string[]
        readonly sourcesContent: readonly string[]
        readonly names: readonly string[]
        readonly mappings: string
    } | null
}

export interface HostSession {
    readonly root: string
    readonly config: { readonly file: string }
    /**
     * The generated root (`typegen.output`, default `.tx/`), absolute. Only TX writes it: the events its own writes
     * produce are never edits (session reference H).
     */
    readonly generatedRoot: string
    /** The committed revision, `null` before the first commit. */
    readonly current: HostSessionRevision | null
    /**
     * The revision the last apply built and could not commit, until a commit, or `null`: before the first commit, the
     * modules and CSS entries the session would compile.
     */
    readonly rejected: HostSessionRevision | null
    /** Builds and commits after file events, resolving with the committed revision; rejects with the diagnostics. */
    apply(changes: readonly FileChange[]): Promise<HostSessionRevision>
    /** Renders and commits the `.tx/` types of the committed revision, queued behind its mutations. */
    renderTypes(): Promise<unknown>
    /**
     * A dev host's work after a commit: the committed revision's types, then with `warm` the work between edits (the
     * host's knowledge, its standby). Queued behind its mutations; it stops quietly once an `apply` waits behind it.
     * `typed` hears that the committed revision's types are on disk, before the warm work; it must not throw.
     */
    afterCommit(work: {
        readonly warm: boolean
        readonly typed?: () => void
    }): Promise<unknown>
    css(entry: string): string
    /**
     * The entries the session builds and each one's CSS entry file (absolute), from the config alone: what a host
     * routes when no revision exists yet (a first build that throws builds none).
     */
    configuredEntries(): readonly {
        readonly id: string
        readonly css: string
    }[]
    /** What a host watches for the committed revision: input files and source contexts. */
    watchPlan(): TxWatchPlan
    /** A module's residual and its V3 source map (`null`: the file's own bytes), or `null` when TX does not compile it. */
    transform(file: string, code?: string): HostResidual | null
    /**
     * Every entry of the committed revision and the packages it links: what decides whether a library's
     * precompiled CSS is replaced. Absent: no package is linked.
     */
    linkedPackages?(): ReadonlyMap<string, readonly LinkedPackage[]>
    dispose(): Promise<void>
}

export interface HostSessionOptions {
    readonly root: string
    readonly configFile?: string
    /** The config as data (a host's object config); `configFile` then only names it. */
    readonly config?: unknown
    /** The session's knowledge store mode. */
    readonly cacheMode?: StoreMode
    /** The entries to build; default every configured entry. */
    readonly entries?: readonly string[]
    /** Per entry: files that replace its `include` patterns. */
    readonly sourceFiles?: Readonly<Record<string, readonly string[]>>
    /** Per entry: the bytes its CSS entry is built from in place of the file's (PostCSS's root). */
    readonly cssOverrides?: Readonly<Record<string, string>>
    /** Hears each stage of the session's work as it closes (the Vite plugin's private observer); never changes one. */
    readonly onStage?: (timing: HostStageTiming) => void
}

/** Starts a session for a host: the CSS is served by the host, so the session writes none. */
export type HostSessionFactory = (
    options: HostSessionOptions
) => Promise<HostSession>
