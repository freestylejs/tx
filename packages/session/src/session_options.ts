import type { TailwindHost, TxDiagnostic } from '@tailwind-x/model'
import type { CommitFaults } from './commit/output_transaction.ts'
import type { EntryRevision } from './pipeline/entry_pipeline.ts'
import type { StageTiming } from './pipeline/stage_clock.ts'
import type { ProposalFaults } from './proposal/proposal_engine.ts'
import type { ResolverClient } from './resolver/index.ts'
import type { StoreMode } from './store/knowledge_store.ts'
import type { TypesResult } from './types/types_stage.ts'

/** What becomes of a session's CSS: written to the entries' outputs, served by a bundler host, or only checked. */
export type CssUse = 'written' | 'served' | 'checked'

/** How a session starts (`Session.start`). */
export interface SessionOptions {
    /** The project root; default the config file's directory, else the working directory. */
    readonly root?: string
    /** Default `<root>/tx.config.ts`. */
    readonly configFile?: string
    /** Entries to build (`--entry`); default every configured entry. */
    readonly entries?: readonly string[]
    /** `bypass` for `--no-cache`, `read-only` for `tx check`. Default `read-write`. */
    readonly store?: StoreMode
    /** Ports; the defaults are the real children. */
    readonly host?: TailwindHost
    readonly resolver?: ResolverClient
    readonly now?: () => number
    /** Hears each stage of the session's own runs as it closes (the TUI's live progress); never changes a timing. */
    readonly onStage?: (timing: StageTiming) => void
    /** What becomes of the CSS. Default `written` (the CLI); the store's mode says nothing of it. */
    readonly css?: CssUse
    /** Test-only commit fault injection (I9). */
    readonly commitFaults?: CommitFaults
    /** Test-only: an input moving during a proposal (session reference C6.3). */
    readonly proposalFaults?: ProposalFaults
    /** The config as data (the session API's object config); `configFile` then only names it. */
    readonly config?: unknown
    /** Per entry: files that replace its `include` patterns (a host's `sourceFiles`). */
    readonly sourceFiles?: Readonly<Record<string, readonly string[]>>
    /**
     * Per entry: the bytes its CSS entry is built from in place of the file's (PostCSS's current root, the one-shot
     * build's `cssOverrides`). Imports still resolve from the file's directory.
     */
    readonly cssOverrides?: Readonly<Record<string, string>>
}

/** A computed project revision (architecture §3.1 D6 before commit, D7 after). */
export interface Revision {
    readonly entries: ReadonlyMap<string, EntryRevision>
    readonly diagnostics: readonly TxDiagnostic[]
    readonly stages: readonly StageTiming[]
    readonly wallMs: number
}

/** What `tx prepare` committed: the `.tx/` files, with the stages that made them. */
export interface PreparedTypes extends TypesResult {
    readonly stages: readonly StageTiming[]
    readonly wallMs: number
}
