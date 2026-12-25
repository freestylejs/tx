// Messages between the playground UI and its local server
// (app/playground/README.md, "Protocol"). One WebSocket carries JSON
// objects of shape { v: 1, type, ... }. The UI never compiles or executes
// user code; every value below is produced by the real engine in a session.

export const PROTOCOL_VERSION = 1

/** Files a session accepts from the UI; everything else is rejected. */
export const EDITABLE_FILE =
    /^(?:index\.html|tx\.config\.ts|src\/(?:[\w.-]+\/)*[\w.-]+\.(?:ts|tsx|css))$/u
export const LIMITS = {
    files: 40,
    totalBytes: 256 * 1024,
    fileBytes: 64 * 1024,
} as const

export type FileMap = Readonly<Record<string, string>>

/** One file of a patch: its new content, or its deletion. */
export type FileChange =
    | { readonly file: string; readonly content: string }
    | { readonly file: string; readonly deleted: true }

/** Why a Tailwind release is listed: the floor, the registry's newest, or one the repository tests. */
export type ReleaseRole = 'floor' | 'latest' | 'tested'

export interface TailwindRelease {
    readonly version: string
    readonly roles: readonly ReleaseRole[]
}

/** Where the release list came from: the npm registry, or (offline) the tested releases alone. */
export type ReleaseSource = 'registry' | 'tested-only'

export interface EngineInfo {
    /** The key identifies the packed bytes (a digest of the files, not of the archives). */
    readonly key: string
    readonly commit: string
    readonly dirty: boolean
    readonly version: string
}

/** A stage of the session's own work: its name, how long it took and what it noted. */
export interface StageInfo {
    readonly stage: string
    readonly ms: number
    readonly notes: Readonly<Record<string, number | string>>
}

export interface DiagnosticInfo {
    readonly code: string
    readonly message: string
    readonly entryId?: string
    readonly location?: {
        readonly file: string
        readonly line: number
        readonly column: number
    }
    readonly styleName?: string
    readonly key?: string
    readonly candidate?: string
    readonly propertyPath?: readonly string[]
    readonly variantPath?: readonly string[]
    readonly tokenPath?: readonly string[]
    readonly suggestedResolution?: string
}

/** What a committed revision's candidates gained and lost against the one committed before it. */
export interface CandidateDelta {
    readonly additions: readonly string[]
    readonly removals: readonly string[]
}

export interface EntryInfo {
    readonly entryId: string
    /** The entry's CSS entry file, project-relative. */
    readonly cssEntry: string
    readonly tailwind: string
    readonly candidates: readonly string[]
    readonly cssBytes: number
    /** Against the previous committed revision; `null` for the session's first commit. */
    readonly delta: CandidateDelta | null
    /** The diagnostics the committed entry carries (warnings and notes). */
    readonly diagnostics: readonly DiagnosticInfo[]
}

/** Why a mutation failed: the diagnostics it carries, or an error that carries none. */
export type FailureInfo =
    | {
          readonly kind: 'diagnostics'
          readonly diagnostics: readonly DiagnosticInfo[]
      }
    | { readonly kind: 'error'; readonly message: string }

interface RevisionBase {
    /** Mutation number within the session: 1 for the first build. */
    readonly n: number
    readonly phase: 'start' | 'apply'
    readonly files: readonly string[]
    readonly wallMs: number
    readonly stages: readonly StageInfo[]
}

/** A mutation that committed a revision (with the revision's own diagnostics), or failed and left the committed one. */
export type RevisionInfo =
    | (RevisionBase & {
          readonly status: 'committed'
          readonly diagnostics: readonly DiagnosticInfo[]
      })
    | (RevisionBase & {
          readonly status: 'failed'
          readonly failure: FailureInfo
      })

export interface ProjectInfo {
    /** The mutation that committed the project the entries describe. */
    readonly n: number
    readonly entries: readonly EntryInfo[]
}

/** The packages a session's cell installed, read from their manifests. */
/** What Monaco needs to type-check a project: the installed packages' declarations and where their subpaths resolve. */
export interface EditorTypesInfo {
    /** `node_modules/<package>/<file>` to its text. */
    readonly files: FileMap
    /** TypeScript `paths`: a package subpath to the declaration file its `exports` names. */
    readonly paths: Record<string, string[]>
}

export interface InstalledInfo {
    readonly tailwindcss: string
    readonly oxide: string
    readonly vite: string
}

export type ClientMessage =
    | {
          readonly v: 1
          readonly type: 'session.open'
          readonly tailwind: string
          readonly files: FileMap
      }
    | {
          readonly v: 1
          readonly type: 'files.patch'
          readonly changes: readonly FileChange[]
      }
    | { readonly v: 1; readonly type: 'css.get'; readonly entryId: string }
    | { readonly v: 1; readonly type: 'module.get'; readonly file: string }
    | { readonly v: 1; readonly type: 'session.close' }

export type ServerMessage =
    | {
          readonly v: 1
          readonly type: 'hello'
          readonly engine: EngineInfo
          readonly releases: readonly TailwindRelease[]
          readonly releaseSource: ReleaseSource
          readonly defaultTailwind: string
      }
    | {
          readonly v: 1
          readonly type: 'session.progress'
          readonly step: string
          readonly detail?: string
      }
    | {
          readonly v: 1
          readonly type: 'session.ready'
          readonly previewUrl: string
          readonly installed: InstalledInfo
          readonly readyMs: number
      }
    | {
          readonly v: 1
          readonly type: 'revision.start'
          readonly n: number
          readonly phase: 'start' | 'apply'
          readonly files: readonly string[]
      }
    | {
          readonly v: 1
          readonly type: 'revision.stage'
          /** The running mutation's number; `null` for work that closed with no mutation running (after a commit). */
          readonly n: number | null
          readonly stage: StageInfo
      }
    | {
          readonly v: 1
          readonly type: 'revision'
          readonly revision: RevisionInfo
          /** The committed project after the mutation; `null` before the first commit. */
          readonly project: ProjectInfo | null
      }
    | {
          readonly v: 1
          readonly type: 'types'
          /** The mutation whose committed revision the declarations belong to. */
          readonly n: number
          /** The `.tx/` tree for the editor, keyed by project-relative path. */
          readonly files: FileMap
      }
    | {
          readonly v: 1
          readonly type: 'css'
          readonly entryId: string
          /** The committed revision's CSS for the entry. */
          readonly committed: string
          /** The bytes the dev server answers for the entry's stylesheet request (`<entry>?direct`). */
          readonly delivered: string
          /** The CSS text in the stylesheet module the dev server serves for the entry, the module a page imports. */
          readonly served: string
      }
    | {
          readonly v: 1
          readonly type: 'module'
          readonly file: string
          readonly source: string
          readonly code: string | null
          readonly error: string | null
      }
    | {
          readonly v: 1
          readonly type: 'session.error'
          readonly code: string
          readonly message: string
      }

/** Messages the preview iframe posts to the playground window. */
export type PreviewMessage =
    | {
          readonly source: 'tx-playground-preview'
          readonly kind: 'console'
          readonly level: 'log' | 'info' | 'warn' | 'error' | 'debug'
          readonly text: string
      }
    | {
          readonly source: 'tx-playground-preview'
          readonly kind: 'hmr'
          readonly event: 'update' | 'full-reload' | 'error'
          readonly text: string
      }
    | {
          readonly source: 'tx-playground-preview'
          readonly kind: 'ready'
          readonly href: string
      }

export function validateFiles(files: FileMap): string | null {
    const entries = Object.entries(files)
    if (entries.length > LIMITS.files)
        return `A project holds at most ${LIMITS.files} files.`
    let total = 0
    for (const [name, content] of entries) {
        if (!EDITABLE_FILE.test(name) || name.includes('..'))
            return `${name} is not an editable project file.`
        const bytes = new TextEncoder().encode(content).byteLength
        if (bytes > LIMITS.fileBytes)
            return `${name} exceeds ${LIMITS.fileBytes / 1024} KB.`
        total += bytes
    }
    if (total > LIMITS.totalBytes)
        return `The project exceeds ${LIMITS.totalBytes / 1024} KB.`
    return null
}
