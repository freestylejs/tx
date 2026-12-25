/**
 * V1.0's session contract types, frozen for `session_inventory.test.ts`: V1 `packages/build-session/src/contracts.ts`
 * and `brands.ts`, with the `@tailwind-x/spec` and `@tailwind-x/transformer` types they name (`SourceRange`,
 * `TxDiagnosticData`, `CandidateForm`, `CandidateSyntax`, `CandidateValidation`, `TransformedModule`) and its
 * `formatDiagnostics`, as V1.0 declares them.
 *
 * Each leaf the inventory compares on its own row (the brands, `SourceRange`, `TxDiagnosticData`, the candidate
 * results, the committed artifacts, the projection, the config) is V1's own here, but the composite types below name
 * the facade's leaf instead. A leaf that differs then shows on its own row once, not on every type that contains it.
 * `TxConfig`/`TxConfigInput` are the config surface's (verified by the config tests), named from the facade.
 */
import type { TxConfig, TxConfigInput } from '@tailwind-x/model'
import type * as Next from '../../session.ts'

declare const digestBrand: unique symbol
declare const revisionBrand: unique symbol
declare const fileIdBrand: unique symbol

// Leaves, V1's own.
export type TxDigest = string & { readonly [digestBrand]: true }
export type TxRevision = string & { readonly [revisionBrand]: true }
export type TxFileId = string & { readonly [fileIdBrand]: true }

export interface SourceRange {
    readonly start: number
    readonly end: number
    readonly startByte: number
    readonly endByte: number
    readonly line: number
    readonly column: number
}

export interface TxDiagnosticData {
    readonly code: string
    readonly message: string
    readonly entryId?: string
    readonly location?: {
        readonly file: string
        readonly line: number
        readonly column: number
    }
    readonly styleName?: string
    readonly propertyPath?: readonly string[]
    readonly variantPath?: readonly string[]
    readonly channel?: string
    readonly candidate?: string
    readonly arbitraryKinds?: readonly string[]
    readonly atomProvenance?: string
    readonly namespace?: string
    readonly tokenPath?: readonly string[]
    readonly themeId?: string
    readonly modeSlot?: 'shared' | 'light' | 'dark'
    readonly dependencyChain?: readonly string[]
    readonly cssOwner?: string
    readonly tailwindVersionExact?: string
    readonly adapterCapabilityDigest?: string
    readonly ownershipPath?: readonly string[]
    readonly suggestedResolution?: string
    readonly details?: Readonly<Record<string, unknown>>
}

export type TxArbitraryKind = 'property' | 'value' | 'modifier'

export interface CandidateForm {
    readonly variants: readonly string[]
    readonly utility: string
    readonly root: string | null
    readonly value: string | null
    readonly modifier: string | null
    readonly important: boolean
}

export interface CandidateSyntax extends CandidateForm {
    readonly arbitraryKinds: readonly TxArbitraryKind[]
}

export type CandidateValidation =
    | {
          readonly valid: true
          readonly canonical: string
          readonly emits: boolean
          readonly syntax: CandidateSyntax
      }
    | { readonly valid: false; readonly reason: string }

// Composites, over the facade's leaves.
type Digest = Next.TxDigest
type FileId = Next.TxFileId
type Revision = Next.TxRevision
type Diagnostic = Next.TxDiagnosticData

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
    readonly id: FileId
    readonly digest: Digest
    readonly role: TxFileRole
}

export interface TxWatchContext {
    readonly directory: FileId
    readonly root: FileId
    readonly include: readonly string[]
    readonly exclude: readonly string[]
    readonly literalDirectory?: string
}

export interface TxWatchPlan {
    readonly files: readonly FileId[]
    readonly contexts: readonly TxWatchContext[]
}

export interface TxEntryInputGraph {
    readonly entryId: string
    readonly cssEntry: FileId
    readonly files: readonly TxFileRecord[]
    readonly configDigest: Digest
    readonly policyDigest: Digest
}

export type TxGeneratedArtifactKind =
    | 'type'
    | 'schema'
    | 'registry'
    | 'manifest'
    | 'theme-css'

export interface TxGeneratedArtifact {
    readonly file: FileId
    readonly kind: TxGeneratedArtifactKind
    readonly content: string
    readonly digest: Digest
}

export interface TxEntrySnapshot {
    readonly entryId: string
    readonly inputGraph: TxEntryInputGraph
    readonly resolvedStateDigest: Digest
    readonly artifacts: Next.TxCommittedEntryArtifacts
    readonly generated: readonly TxGeneratedArtifact[]
    readonly linkedPackages: readonly string[]
    readonly projection: { readonly mode: 'complete' }
    readonly digest: Digest
}

export interface TxProjectSnapshot {
    readonly revision: Revision
    readonly entries: ReadonlyMap<string, TxEntrySnapshot>
    readonly watchPlan: TxWatchPlan
    readonly projectGenerated: readonly TxGeneratedArtifact[]
    readonly generated: readonly TxGeneratedArtifact[]
    readonly generatedFiles: ReadonlySet<FileId>
    readonly ownedDirectories: readonly FileId[]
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
    readonly cacheMode?: 'read-write' | 'read-only' | 'bypass'
    readonly sourceFiles?: Readonly<Record<string, readonly string[]>>
    /** V1's `PreparedEntry['scanner']`, an in-process scanner adapter (removed, an approved change). */
    readonly scanner?: object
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
    readonly fold?: 'live' | 'literal'
}

export interface TxTransformResult {
    readonly code: string
    readonly map: string | null
    readonly foldedCalls: number
    readonly boundHandles: number
    readonly entryIds: readonly string[]
    readonly revision: Revision
    readonly inputDigest: Digest
    readonly outputFile: FileId | null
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
    readonly transformedModules: readonly FileId[]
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
    readonly replaceCssEntries: readonly string[]
    readonly invalidateModules: readonly FileId[]
    readonly reloadRequired: boolean
    readonly watchAdded: TxWatchPlan
    readonly watchRemoved: TxWatchPlan
}

export type TxTransition =
    | { readonly kind: 'unchanged'; readonly snapshot: TxProjectSnapshot }
    | {
          readonly kind: 'committed'
          readonly previousRevision: Revision | null
          readonly snapshot: TxProjectSnapshot
          readonly delta: TxOutputDelta
          readonly effects: TxHostEffects
      }

export interface TxSourceRef {
    readonly file: FileId
    readonly sourceDigest: Digest
    readonly range: Next.TxSourceRange
}

export interface TxStyleEvidenceRow {
    readonly entryId: string
    readonly declarationName: string | null
    readonly styleName: string | null
    readonly path: readonly string[]
    readonly channel: string | null
    readonly mode: 'replace' | 'marker' | 'verbatim'
    readonly candidate: string
    readonly cells: readonly string[]
    readonly source: TxSourceRef
    readonly value: TxSourceRef | null
}

export interface TxFileEvidence {
    readonly file: FileId
    readonly sourceDigest: Digest
    readonly entries: readonly string[]
    readonly rows: readonly Next.TxStyleEvidenceRow[]
    readonly ownedSpans: readonly Next.TxSourceRange[]
    readonly dependencies: readonly FileId[]
}

export interface TxCssRoute {
    readonly entryId: string
    readonly cssEntry: FileId
    readonly linkedPackages: readonly string[]
}

export interface TxProposalBatch {
    readonly changes: readonly {
        readonly kind: 'update'
        readonly file: string
        readonly source: string
    }[]
}

export type TxProposal =
    | { readonly kind: 'unchanged'; readonly baseRevision: Revision }
    | {
          readonly kind: 'rejected'
          readonly baseRevision: Revision
          readonly diagnostics: readonly Diagnostic[]
      }
    | {
          readonly kind: 'stale'
          readonly baseRevision: Revision
          readonly cause: 'overtaken' | 'input-moved'
      }
    | {
          readonly kind: 'proposed'
          readonly baseRevision: Revision
          readonly revision: Revision
          readonly warnings: readonly Diagnostic[]
          readonly routes: readonly TxCssRoute[]
          css(entryId: string): string
          transform(input: TxTransformRequest): TxTransformResult | null
          evidence(file: string): Next.TxFileEvidence | null
      }

export interface TxCandidateResults {
    readonly validate: Next.TxCandidateValidation
    readonly classify: Next.TxCandidateClassification
    readonly order: number | null
}

export interface TxCandidateQuery<
    K extends keyof TxCandidateResults = keyof TxCandidateResults,
> {
    readonly kind: K
    readonly candidates: readonly string[]
}

export interface TxCandidateAnswer<
    K extends keyof TxCandidateResults = keyof TxCandidateResults,
> {
    readonly revision: Revision
    readonly resolvedStateDigest: Digest
    readonly results: readonly TxCandidateResults[K][]
}

export interface TxArtifactStore {
    begin(revision: Revision): Promise<TxArtifactTransaction>
}

export interface TxArtifactTransaction {
    stage(artifacts: readonly TxGeneratedArtifact[]): Promise<void>
    commit(): Promise<void>
    abort(): Promise<void>
}

export interface TxDevelopmentBuildSession {
    start(): Promise<Next.TxTransition>
    apply(batch: TxChangeBatch): Promise<Next.TxTransition>
    diagnose(): Promise<readonly Diagnostic[]>
    reachableCss(entryId: string, modules: readonly string[]): Promise<string>
    rejectedFiles(): readonly string[]
    current(): Next.TxProjectSnapshot
    css(entryId: string): string
    transform(input: TxTransformRequest): Next.TxTransformResult | null
    evidence(file: string): Next.TxFileEvidence | null
    propose(batch: TxProposalBatch): Promise<Next.TxProposal>
    candidates<K extends keyof Next.TxCandidateResults>(
        entryId: string,
        query: Next.TxCandidateQuery<K>
    ): Promise<Next.TxCandidateAnswer<K>>
    dispose(): Promise<void>
}

// The public functions, as V1 declares them.
export declare function createDevelopmentBuildSession(
    options: Next.TxBuildSessionOptions
): Next.TxDevelopmentBuildSession
export declare function buildProjectOnce(
    options: Next.TxOneShotBuildOptions
): Promise<Next.TxProjectSnapshot>
export declare function cssRoutes(
    snapshot: Next.TxProjectSnapshot
): readonly Next.TxCssRoute[]
export declare function fileEvidence(
    snapshot: Next.TxProjectSnapshot,
    rootDirectory: string,
    file: string
): Next.TxFileEvidence | null
export declare function formatDiagnostics(
    error: unknown,
    root: string,
    prefix?: string,
    read?: (file: string) => string | undefined
): string
