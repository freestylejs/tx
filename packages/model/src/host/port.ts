import type { ReadSet } from '../knowledge/evidence.ts'
import type {
    CommittedRuleSheet,
    EntrySource,
    HostResults,
    LevelTwoIdentity,
    ScanContent,
    SourceEntry,
    StoredLevelOne,
} from './protocol.ts'

/**
 * The `TailwindHost` port (architecture §10.1): the session's only way to run Tailwind, Oxide, plugins and `tx.config.ts`.
 * Implemented by `@tailwind-x/tailwind` (a killable child process); tests may record it. Every request has a
 * deadline; every reply carries the host's read-set digest.
 */
export interface HostReply<T> {
    readonly result: T
    /** Everything the host has executed or read so far. */
    readonly readSetDigest: string
    /** Time the host spent on the request. */
    readonly computeMs: number
    /** Time from the request to its validated answer in the session, spawn included. */
    readonly totalMs: number
}

/** What a `facts` request asks for beside the used classes. */
export interface FactOptions {
    /** Classes written in one array value (keys-and-merging §4.7), each ordered by one `getClassOrder`. */
    readonly bundles?: readonly (readonly string[])[]
    /** Whether a class that emits no CSS comes with its nearest classes: what a diagnostic names, and a probe does not. */
    readonly suggest?: boolean
    /** Whether to return per-candidate fact answers; defaults to `!rules` when omitted. */
    readonly answers?: boolean
    /** Whether to return the full Tailwind-compiled rules for each requested candidate. */
    readonly rules?: boolean
    /** Whether to also return parsed candidate forms in the same round trip (for `validate`). */
    readonly forms?: boolean
    /** The committed build output, used rather than building candidates already present in it. */
    readonly committedRules?: CommittedRuleSheet
}

export interface LevelOneOptions {
    /** The store record by path; default none. */
    readonly stored?: StoredLevelOne | null
    /** The loaded state's theme prefix; default none. */
    readonly prefix?: string | null
    /** Whether the reply carries Level 1's summary; default `false`. */
    readonly summary?: boolean
}

export interface TailwindHost {
    /** Loads a project state; respawns the host first when anything it executed or read has changed. */
    loadState(
        root: string,
        entry: EntrySource
    ): Promise<HostReply<HostResults['loadState']>>
    /** Level 1 knowledge of the root's Tailwind (`@import "tailwindcss";` alone), kept in the host. */
    level1(
        root: string,
        options?: LevelOneOptions
    ): Promise<HostReply<HostResults['level1']>>
    /**
     * Readies a standby holding Level 1 of the root's Tailwind from its store record, which runs no user code: the next
     * fresh host (a respawn after an edited plugin or config) starts from it, and a promoted standby is replaced at once
     * (architecture §6). A dev session only; a host without children need not have one.
     */
    standby?(root: string, options: LevelOneOptions): void
    /** Level 2 knowledge of the loaded project state over Level 1, kept in the host. */
    level2(): Promise<HostReply<HostResults['level2']>>
    /**
     * The same knowledge kept in the host, replying with its summary's identity alone (`sameState`): for a caller that
     * holds the summary already, such as a stored Level 2.
     */
    level2(options: {
        readonly summary: false
    }): Promise<HostReply<LevelTwoIdentity>>
    /** Replaces the loaded state's theme values (the projection's `values` half); knowledge stays. */
    themeValues(values: string): Promise<HostReply<HostResults['themeValues']>>
    /** Candidate knowledge and, when requested, full candidate rules under the loaded state. */
    facts(
        candidates: readonly string[],
        options?: FactOptions
    ): Promise<HostReply<HostResults['facts']>>
    /** How Tailwind parses and prints each candidate under the loaded state. */
    candidateForms(
        candidates: readonly string[]
    ): Promise<HostReply<HostResults['candidateForms']>>
    /** CSS for `candidates` from the loaded state's retained compiler. */
    build(
        candidates: readonly string[]
    ): Promise<HostReply<HostResults['build']>>
    /**
     * CSS for exactly `candidates` from a fresh compile of the loaded state's CSS; the retained compiler is untouched.
     * Without `inline`, `@source inline()` rules are left out (a package's foundation and module CSS).
     */
    buildExact(
        candidates: readonly string[],
        inline: boolean
    ): Promise<HostReply<HostResults['buildExact']>>
    /** The authored companion and any forbidden projection-variable reads, including reads through theme defaults. */
    authoredCss(
        foundation: string
    ): Promise<HostReply<HostResults['authoredCss']>>
    /** Oxide's candidates of `files` and `contents`, with the root's own `@tailwindcss/oxide`. */
    scan(
        root: string,
        files: readonly string[],
        contents: readonly ScanContent[]
    ): Promise<HostReply<HostResults['scan']>>
    /**
     * The files the root's own Oxide enumerates for `sources` (Tailwind's semantics, every release), plus automatic
     * detection from `root` when `auto`.
     */
    files(
        root: string,
        sources: readonly SourceEntry[],
        auto: boolean
    ): Promise<HostReply<HostResults['files']>>
    /** The loaded state's whole evidence (tests, `tx inspect`). */
    evidence(): Promise<HostReply<HostResults['evidence']>>
    /**
     * The root's Tailwind and Oxide exactly as a build resolves and loads them, and the installed version of each of
     * `packages` (`tx doctor`); loads no state.
     */
    environment(
        root: string,
        packages: readonly string[]
    ): Promise<HostReply<HostResults['environment']>>
    /** Evaluates a `tx.config.ts` to data. */
    config(
        root: string,
        path: string
    ): Promise<HostReply<HostResults['config']>>
    readSet(): Promise<HostReply<ReadSet>>
    /** The loaded state's reads so far (`loadState`'s `stateReads`, with what its later work read). */
    stateReads(): Promise<HostReply<ReadSet>>
    /** Drops the loaded state's retained compiler (a failed proposal); knowledge stays. */
    reset(): Promise<HostReply<HostResults['reset']>>
    /** Stops the host for good. */
    dispose(): Promise<void>
}
