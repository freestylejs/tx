/**
 * The session API's contract types (architecture §10.5, `@tailwind-x/core/session`): `TxDevelopmentBuildSession` and the records
 * it returns. The authority for the query ports is `docs/reference/session.md`.
 */
import type { SourceRange as TxSourceRange } from '@tailwind-x/frontend'
import type {
    OmissionReason as TxOmissionReason,
    TxConfig,
    TxConfigInput,
    TxDiagnostic,
} from '@tailwind-x/model'

export type { TxOmissionReason, TxSourceRange }

declare const digestBrand: unique symbol
declare const revisionBrand: unique symbol
declare const fileIdBrand: unique symbol

/** `sha256:` and 64 lowercase hex digits of the SHA-256 of the bytes (text as UTF-8). */
export type TxDigest = string & { readonly [digestBrand]: true }
/** A canonical absolute file path. */
export type TxFileId = string & { readonly [fileIdBrand]: true }
/** Opaque: compare revisions for equality only. */
export type TxRevision = string & { readonly [revisionBrand]: true }

/** One diagnostic as the session reports it. */
export type TxDiagnosticData = TxDiagnostic

export type TxFileChange =
    | {
          readonly kind: 'create'
          readonly file: string
          readonly source?: string
      }
    | {
          readonly kind: 'update'
          readonly file: string
          readonly source?: string
      }
    | { readonly kind: 'delete'; readonly file: string }

export interface TxChangeBatch {
    readonly changes: readonly TxFileChange[]
}

export type TxFileRole =
    | 'config'
    | 'css-entry'
    | 'source'
    | 'tailwind-dependency'
    | 'resolver-metadata'
    | 'package-manifest'
    | 'generated'

export interface TxFileRecord {
    readonly id: TxFileId
    readonly digest: TxDigest
    readonly role: TxFileRole
}

export interface TxWatchContext {
    /** The static watch base; patterns remain in the normalized root coordinate system. */
    readonly directory: TxFileId
    readonly root: TxFileId
    readonly include: readonly string[]
    readonly exclude: readonly string[]
    /** A literal provider directory, relative to root, selects its whole subtree. */
    readonly literalDirectory?: string
}

export interface TxWatchPlan {
    readonly files: readonly TxFileId[]
    readonly contexts: readonly TxWatchContext[]
}

export interface TxEntryInputGraph {
    readonly entryId: string
    readonly cssEntry: TxFileId
    readonly files: readonly TxFileRecord[]
    readonly configDigest: TxDigest
    readonly policyDigest: TxDigest
}

export type TxGeneratedArtifactKind = 'type'

export interface TxGeneratedArtifact {
    readonly file: TxFileId
    readonly kind: TxGeneratedArtifactKind
    readonly content: string
    readonly digest: TxDigest
}

/** What an entry's committed revision built; it promises nothing beyond this type (session reference B3). */
export interface TxCommittedEntryArtifacts {
    readonly css: string
    /** Every candidate the CSS was built for, in UTF-8 order. */
    readonly candidates: readonly string[]
    readonly diagnostics: readonly TxDiagnosticData[]
}

export interface TxEntrySnapshot {
    readonly entryId: string
    readonly inputGraph: TxEntryInputGraph
    /** The entry's knowledge digest: it changes with the Tailwind version and the state's every input. */
    readonly resolvedStateDigest: TxDigest
    readonly artifacts: TxCommittedEntryArtifacts
    readonly generated: readonly TxGeneratedArtifact[]
    /** `package@version` of each linked package, sorted. */
    readonly linkedPackages: readonly string[]
    readonly digest: TxDigest
}

export interface TxProjectSnapshot {
    readonly revision: TxRevision
    readonly entries: ReadonlyMap<string, TxEntrySnapshot>
    readonly watchPlan: TxWatchPlan
    /** The project's own generated files (`.tx/env.d.ts`, the entry modules). */
    readonly projectGenerated: readonly TxGeneratedArtifact[]
    /** The project's generated files and every entry's, by file. */
    readonly generated: readonly TxGeneratedArtifact[]
    readonly generatedFiles: ReadonlySet<TxFileId>
    /** Directories inside the project only TX writes (the knowledge store): a watching host may ignore them. */
    readonly ownedDirectories: readonly TxFileId[]
}

export type TxConfigSource =
    | { readonly kind: 'object'; readonly config: TxConfig | TxConfigInput }
    | { readonly kind: 'file'; readonly file: string }

export interface TxCssOverride {
    readonly source: string
    readonly baseDirectory: string
    readonly fileName: string | null
}

export interface TxBuildSessionOptions {
    readonly rootDirectory: string
    readonly config: TxConfigSource
    /** Store access: `read-only` for `tx check`, `bypass` for `--no-cache`. */
    readonly cacheMode?: 'read-write' | 'read-only' | 'bypass'
    /** Per entry: files that replace the entry's `include` patterns. */
    readonly sourceFiles?: Readonly<Record<string, readonly string[]>>
    /** The entries to build; every configured entry when absent. */
    readonly entries?: readonly string[]
}

export interface TxOneShotBuildOptions extends TxBuildSessionOptions {
    readonly cssOverrides?: Readonly<Record<string, TxCssOverride>>
}

export interface TxTransformRequest {
    readonly file: string
    readonly source: string
    readonly sourceMap: boolean
    readonly outputFile?: string
    /** `literal` for a production build: a read of an imported handle folds to its class. `live` (default) keeps it. */
    readonly fold?: 'live' | 'literal'
}

export interface TxTransformResult {
    readonly code: string
    /** A V3 source map as JSON, `null` when the residual is the file's own bytes or none was asked for. */
    readonly map: string | null
    readonly foldedCalls: number
    readonly boundHandles: number
    readonly entryIds: readonly string[]
    readonly revision: TxRevision
    readonly inputDigest: TxDigest
    readonly outputFile: TxFileId | null
}

export interface TxCandidateDelta {
    readonly kind: 'unchanged' | 'additions-only' | 'reset-required'
    readonly additions: readonly string[]
    readonly removals: readonly string[]
}

export interface TxEntryOutputDelta {
    readonly inputGraphChanged: boolean
    readonly resolvedStateChanged: boolean
    readonly candidates: TxCandidateDelta
    readonly cssChanged: boolean
    readonly transformedModules: readonly TxFileId[]
    readonly linkSurfaceChanged: boolean
    readonly typeSurfaceChanged: boolean
    readonly dependenciesChanged: boolean
}

export interface TxOutputDelta {
    readonly entries: ReadonlyMap<string, TxEntryOutputDelta>
    readonly addedEntries: readonly string[]
    readonly removedEntries: readonly string[]
    readonly projectGeneratedSetChanged: boolean
}

export interface TxHostEffects {
    /** CSS entries whose committed CSS must be replaced. */
    readonly replaceCssEntries: readonly string[]
    /** Source and generated modules that must re-enter the host's HMR graph. */
    readonly invalidateModules: readonly TxFileId[]
    /** True only when the project topology cannot be reconciled by native HMR. */
    readonly reloadRequired: boolean
    readonly watchAdded: TxWatchPlan
    readonly watchRemoved: TxWatchPlan
}

export type TxTransition =
    | { readonly kind: 'unchanged'; readonly snapshot: TxProjectSnapshot }
    | {
          readonly kind: 'committed'
          readonly previousRevision: TxRevision | null
          readonly snapshot: TxProjectSnapshot
          readonly delta: TxOutputDelta
          readonly effects: TxHostEffects
      }

/** A location in one file, bound to the digest of the bytes it indexes (session reference B). */
export interface TxSourceRef {
    readonly file: TxFileId
    readonly sourceDigest: TxDigest
    readonly range: TxSourceRange
}

/** One lowered style entry, as an observation: no stable identity and no edit authority. */
export interface TxStyleEvidenceRow {
    readonly entryId: string
    readonly declarationName: string | null
    readonly styleName: string | null
    /** The canonical variant path. */
    readonly path: readonly string[]
    /** The row's authoring key (`padding`), `null` for a verbatim class. */
    readonly key: string | null
    readonly mode: 'replace' | 'marker' | 'verbatim'
    /** The canonical candidate. */
    readonly candidate: string
    readonly cells: readonly string[]
    /** The property assignment; in the declaring module for a spread fragment. */
    readonly source: TxSourceRef
    /** The exact string literal of this row, when one is written in place. */
    readonly value: TxSourceRef | null
}

/** Where the styles of one file were written, in one revision. */
export interface TxFileEvidence {
    readonly file: TxFileId
    readonly sourceDigest: TxDigest
    /** The entries that compile the file, in code-point order. */
    readonly entries: readonly string[]
    readonly rows: readonly TxStyleEvidenceRow[]
    readonly ownedSpans: readonly TxSourceRange[]
    /** The project modules the file's analysis read. */
    readonly dependencies: readonly TxFileId[]
}

/** How a host routes one entry's CSS (session reference §14): plain data `cssRoutes` derives from a revision. */
export interface TxCssRoute {
    readonly entryId: string
    readonly cssEntry: TxFileId
    readonly linkedPackages: readonly string[]
}

/** Updates to existing files, with the caller's bytes, for `propose()` (session reference C). */
export interface TxProposalBatch {
    readonly changes: readonly {
        readonly kind: 'update'
        readonly file: string
        readonly source: string
    }[]
}

/** What `apply` of a proposal batch would commit, computed without committing: never session state. */
export type TxProposal =
    | { readonly kind: 'unchanged'; readonly baseRevision: TxRevision }
    | {
          readonly kind: 'rejected'
          readonly baseRevision: TxRevision
          /** Every failing entry's, in entry order; locations are the caller's bytes. */
          readonly diagnostics: readonly TxDiagnosticData[]
      }
    | {
          readonly kind: 'stale'
          readonly baseRevision: TxRevision
          readonly cause: 'overtaken' | 'input-moved'
      }
    | {
          readonly kind: 'proposed'
          readonly baseRevision: TxRevision
          readonly revision: TxRevision
          readonly warnings: readonly TxDiagnosticData[]
          readonly routes: readonly TxCssRoute[]
          css(entryId: string): string
          transform(input: TxTransformRequest): TxTransformResult | null
          evidence(file: string): TxFileEvidence | null
      }

/** Which parts of a candidate are written in brackets. */
export type TxArbitraryKind = 'property' | 'value' | 'modifier'

/** The parts of a candidate as Tailwind parses and prints it. */
export interface TxCandidateForm {
    /** Variant prefixes written in the candidate, outermost first, printed by Tailwind. */
    readonly variants: readonly string[]
    /** The utility without variants and without the important flag. */
    readonly utility: string
    /** A functional utility's root (`-m` for `-m-4`); null for a static one. */
    readonly root: string | null
    /** The value after the root as printed (`4`, `red-500`, `[3px]`), when functional. */
    readonly value: string | null
    /** The modifier after `/` as printed (`50`, `[0.37]`), when present. */
    readonly modifier: string | null
    readonly important: boolean
}

/** How Tailwind writes a candidate: its printed parts and which of them are arbitrary. */
export interface TxCandidateSyntax extends TxCandidateForm {
    readonly arbitraryKinds: readonly TxArbitraryKind[]
}

export type TxCandidateValidation =
    | {
          readonly valid: true
          readonly canonical: string
          readonly emits: boolean
          readonly syntax: TxCandidateSyntax
      }
    | { readonly valid: false; readonly reason: string }

/** A class declaration omitted from `css` by the model's existing knowledge decisions. */
export interface TxOmittedDeclaration {
    /** CSS property name, as in `css`; custom properties keep their `--` name. */
    readonly property: string
    readonly value: string
    readonly important: boolean
    readonly reason: TxOmissionReason
}

/** A candidate as TX's knowledge has it: its CSS, omissions, authoring key and native properties. */
export interface TxCandidateClassification {
    readonly candidate: string
    readonly css: string | null
    readonly key: string | null
    /** camelCase native properties, UTF-8 order. */
    readonly properties: readonly string[]
    readonly modifiers: readonly string[]
    readonly omitted: readonly TxOmittedDeclaration[]
}

/** One emitting candidate's certified merge facts, encoded exactly as a residual class. */
export interface TxCandidateFacts {
    readonly candidate: string
    readonly key: string
    readonly cells: readonly string[]
    readonly flags: number
}

/** Tailwind's complete, candidate-specific compiled rules; `null` when the candidate emits no CSS. */
export interface TxCandidateRules {
    readonly candidate: string
    readonly css: string
}

/** The full class catalogue and static variants of an entry’s committed Tailwind state. */
export interface TxCatalogueAnswer {
    readonly revision: TxRevision
    readonly resolvedStateDigest: TxDigest
    readonly classes: readonly string[]
    readonly variants: readonly string[]
}

/** What each candidate query kind answers per candidate. */
export interface TxCandidateResults {
    readonly validate: TxCandidateValidation
    readonly classify: TxCandidateClassification
    /** The certified residual class, or `null` when no CSS is emitted. */
    readonly facts: TxCandidateFacts | null
    /** The full compiled CSS rules for one candidate, excluding shared root registrations and defaults. */
    readonly rules: TxCandidateRules | null
    /** The candidate's position in the stylesheet; `null` when not emitted. */
    readonly order: number | null
}

export type TxCandidateKind = keyof TxCandidateResults

export interface TxCandidateQuery<K extends TxCandidateKind = TxCandidateKind> {
    readonly kinds: readonly K[]
    readonly candidates: readonly string[]
}

export interface TxCandidateAnswer<
    K extends TxCandidateKind = TxCandidateKind,
> {
    readonly revision: TxRevision
    readonly resolvedStateDigest: TxDigest
    /** Per-kind results, one entry per candidate in the query's order. */
    readonly results: Readonly<{ [P in K]: readonly TxCandidateResults[P][] }>
}

/** The development session (session reference): one committed revision at a time. */
export interface TxDevelopmentBuildSession {
    start(): Promise<TxTransition>
    apply(batch: TxChangeBatch): Promise<TxTransition>
    /** The current disk state's diagnostics for every entry that owns a rejected file, without committing. */
    diagnose(): Promise<readonly TxDiagnosticData[]>
    /** The entry's CSS when only `modules` ship; commits, retains and writes nothing. */
    reachableCss(entryId: string, modules: readonly string[]): Promise<string>
    /** The files a rejection keeps out of the committed revision. */
    rejectedFiles(): readonly string[]
    current(): TxProjectSnapshot
    css(entryId: string): string
    transform(input: TxTransformRequest): TxTransformResult | null
    evidence(file: string): TxFileEvidence | null
    propose(batch: TxProposalBatch): Promise<TxProposal>
    catalogue(entryId: string): Promise<TxCatalogueAnswer>
    candidates<K extends TxCandidateKind>(
        entryId: string,
        query: TxCandidateQuery<K>
    ): Promise<TxCandidateAnswer<K>>
    dispose(): Promise<void>
}
