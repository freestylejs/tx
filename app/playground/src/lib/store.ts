import type {
    DiagnosticInfo,
    EngineInfo,
    FileMap,
    InstalledInfo,
    ProjectInfo,
    ReleaseSource,
    RevisionInfo,
    ServerMessage,
    StageInfo,
    TailwindRelease,
} from '../../shared/protocol.ts'

export type InspectorTab =
    | 'pipeline'
    | 'css'
    | 'js'
    | 'types'
    | 'candidates'
    | 'diagnostics'

export type Viewport = 'fill' | 375 | 768 | 1280

export interface ConsoleLine {
    readonly id: number
    readonly level:
        | 'log'
        | 'info'
        | 'warn'
        | 'error'
        | 'debug'
        | 'hmr'
        | 'system'
    readonly text: string
    readonly at: number
}

export interface PendingRevision {
    readonly n: number
    readonly phase: 'start' | 'apply'
    readonly files: readonly string[]
    readonly stages: readonly StageInfo[]
}

export interface ModuleView {
    readonly source: string
    readonly code: string | null
    readonly error: string | null
}

export interface State {
    readonly connection: 'connecting' | 'open' | 'closed' | 'unauthorized'
    readonly engine: EngineInfo | null
    readonly releases: readonly TailwindRelease[]
    readonly releaseSource: ReleaseSource | null
    readonly tailwind: string
    readonly templateId: string
    readonly files: FileMap
    readonly open: string
    readonly session: {
        readonly status: 'idle' | 'preparing' | 'ready' | 'error'
        readonly progress: string
        readonly previewUrl: string | null
        readonly installed: InstalledInfo | null
        readonly readyMs: number | null
        readonly error: string | null
        readonly generation: number
    }
    readonly revisions: readonly RevisionInfo[]
    readonly pending: PendingRevision | null
    /** Stages that closed after a commit, by the mutation that committed. */
    readonly late: Readonly<Record<number, readonly StageInfo[]>>
    readonly project: ProjectInfo | null
    /** Each committed revision's project, by the mutation that committed it. */
    readonly projects: Readonly<Record<number, ProjectInfo>>
    readonly types: FileMap
    readonly css: Readonly<
        Record<string, { committed: string; delivered: string; served: string }>
    >
    readonly modules: Readonly<Record<string, ModuleView>>
    readonly console: readonly ConsoleLine[]
    readonly tab: InspectorTab
    readonly viewport: Viewport
    readonly scheme: 'light' | 'dark'
    readonly uiMode: 'system' | 'light' | 'dark'
    readonly previewReloads: number
}

export type Action =
    | { readonly type: 'connection'; readonly status: State['connection'] }
    | { readonly type: 'server'; readonly message: ServerMessage }
    | {
          readonly type: 'project.load'
          readonly templateId: string
          readonly tailwind: string
          readonly files: FileMap
          readonly open: string
      }
    | {
          readonly type: 'file.edit'
          readonly file: string
          readonly content: string
      }
    | { readonly type: 'file.delete'; readonly file: string }
    | { readonly type: 'file.open'; readonly file: string }
    | { readonly type: 'tab'; readonly tab: InspectorTab }
    | { readonly type: 'viewport'; readonly viewport: Viewport }
    | { readonly type: 'scheme'; readonly scheme: 'light' | 'dark' }
    | { readonly type: 'uiMode'; readonly mode: State['uiMode'] }
    | { readonly type: 'console.clear' }
    | {
          readonly type: 'console.push'
          readonly level: ConsoleLine['level']
          readonly text: string
      }
    | { readonly type: 'preview.reload' }

export const initialState: State = {
    connection: 'connecting',
    engine: null,
    releases: [],
    releaseSource: null,
    tailwind: '',
    templateId: 'hello',
    files: {},
    open: 'src/App.tsx',
    session: {
        status: 'idle',
        progress: '',
        previewUrl: null,
        installed: null,
        readyMs: null,
        error: null,
        generation: 0,
    },
    revisions: [],
    pending: null,
    late: {},
    project: null,
    projects: {},
    types: {},
    css: {},
    modules: {},
    console: [],
    tab: 'pipeline',
    viewport: 'fill',
    scheme: 'light',
    uiMode: 'system',
    previewReloads: 0,
}

const MAX_REVISIONS = 60
const MAX_CONSOLE = 400
let consoleId = 0

/** The newest revision: what the page reports as the last build. */
export function latestRevision(
    revisions: readonly RevisionInfo[]
): RevisionInfo | undefined {
    return revisions[0]
}

/** A revision's diagnostics: the committed revision's own, or the ones a failure carries. */
export function diagnosticsOf(
    revision: RevisionInfo | undefined
): readonly DiagnosticInfo[] {
    if (revision === undefined) return []
    if (revision.status === 'committed') return revision.diagnostics
    return revision.failure.kind === 'diagnostics'
        ? revision.failure.diagnostics
        : []
}

/** The message of a failure that carries no diagnostics. */
export function errorOf(revision: RevisionInfo | undefined): string | null {
    return revision?.status === 'failed' && revision.failure.kind === 'error'
        ? revision.failure.message
        : null
}

function pushConsole(
    state: State,
    level: ConsoleLine['level'],
    text: string
): State {
    const line = { id: ++consoleId, level, text, at: Date.now() }
    return {
        ...state,
        console: [...state.console, line].slice(-MAX_CONSOLE),
    }
}

function onRevision(
    state: State,
    revision: RevisionInfo,
    project: ProjectInfo | null
): State {
    const committed = revision.status === 'committed'
    const next: State = {
        ...state,
        pending: null,
        revisions: [revision, ...state.revisions].slice(0, MAX_REVISIONS),
        project: project ?? state.project,
        projects:
            committed && project
                ? { ...state.projects, [revision.n]: project }
                : state.projects,
        // Cached views of the previous revision are no longer current.
        css: committed ? {} : state.css,
        modules: committed ? {} : state.modules,
        tab:
            revision.status === 'failed' && state.tab === 'pipeline'
                ? 'diagnostics'
                : state.tab,
    }
    if (revision.status !== 'failed') return next
    return revision.failure.kind === 'error'
        ? pushConsole(next, 'error', revision.failure.message)
        : revision.failure.diagnostics.reduce(
              (current, diagnostic) =>
                  pushConsole(
                      current,
                      'error',
                      `${diagnostic.code} ${diagnostic.message}`
                  ),
              next
          )
}

function onServer(state: State, message: ServerMessage): State {
    switch (message.type) {
        case 'hello':
            return {
                ...state,
                engine: message.engine,
                releases: message.releases,
                releaseSource: message.releaseSource,
                tailwind: state.tailwind || message.defaultTailwind,
            }
        case 'session.progress':
            return {
                ...state,
                session: {
                    ...state.session,
                    status:
                        state.session.status === 'ready'
                            ? 'ready'
                            : 'preparing',
                    progress: message.detail
                        ? `${message.step} · ${message.detail}`
                        : message.step,
                },
            }
        case 'session.ready':
            return pushConsole(
                {
                    ...state,
                    session: {
                        ...state.session,
                        status: 'ready',
                        progress: '',
                        previewUrl: message.previewUrl,
                        installed: message.installed,
                        readyMs: message.readyMs,
                        error: null,
                    },
                },
                'system',
                `Dev server ready in ${Math.round(message.readyMs)} ms · ${message.previewUrl}`
            )
        case 'revision.start':
            return {
                ...state,
                // A session that starts over numbers from 1 again.
                ...(message.phase === 'start'
                    ? { revisions: [], late: {}, projects: {} }
                    : {}),
                pending: {
                    n: message.n,
                    phase: message.phase,
                    files: message.files,
                    stages: [],
                },
            }
        case 'revision.stage': {
            if (message.n === null) {
                const committed = state.project?.n
                return committed === undefined
                    ? state
                    : {
                          ...state,
                          late: {
                              ...state.late,
                              [committed]: [
                                  ...(state.late[committed] ?? []),
                                  message.stage,
                              ],
                          },
                      }
            }
            return state.pending && state.pending.n === message.n
                ? {
                      ...state,
                      pending: {
                          ...state.pending,
                          stages: [...state.pending.stages, message.stage],
                      },
                  }
                : state
        }
        case 'revision':
            return onRevision(state, message.revision, message.project)
        case 'types':
            return { ...state, types: message.files }
        case 'css':
            return {
                ...state,
                css: {
                    ...state.css,
                    [message.entryId]: {
                        committed: message.committed,
                        delivered: message.delivered,
                        served: message.served,
                    },
                },
            }
        case 'module':
            return {
                ...state,
                modules: {
                    ...state.modules,
                    [message.file]: {
                        source: message.source,
                        code: message.code,
                        error: message.error,
                    },
                },
            }
        case 'session.error':
            return pushConsole(
                {
                    ...state,
                    session: {
                        ...state.session,
                        status:
                            state.session.status === 'ready'
                                ? 'ready'
                                : 'error',
                        error: message.message,
                        progress: '',
                    },
                },
                'error',
                message.message
            )
    }
}

export function reducer(state: State, action: Action): State {
    switch (action.type) {
        case 'connection':
            return { ...state, connection: action.status }
        case 'server':
            return onServer(state, action.message)
        case 'project.load':
            return {
                ...state,
                templateId: action.templateId,
                tailwind: action.tailwind,
                files: action.files,
                open: action.open,
                session: {
                    ...initialState.session,
                    status: 'preparing',
                    progress: 'opening session',
                    generation: state.session.generation + 1,
                },
                revisions: [],
                pending: null,
                late: {},
                project: null,
                projects: {},
                types: {},
                css: {},
                modules: {},
                console: [],
            }
        case 'file.edit':
            return {
                ...state,
                files: { ...state.files, [action.file]: action.content },
            }
        case 'file.delete': {
            const { [action.file]: _removed, ...files } = state.files
            return {
                ...state,
                files,
                open: state.open === action.file ? 'src/App.tsx' : state.open,
            }
        }
        case 'file.open':
            return { ...state, open: action.file }
        case 'tab':
            return { ...state, tab: action.tab }
        case 'viewport':
            return { ...state, viewport: action.viewport }
        case 'scheme':
            return { ...state, scheme: action.scheme }
        case 'uiMode':
            return { ...state, uiMode: action.mode }
        case 'console.clear':
            return { ...state, console: [] }
        case 'console.push':
            return pushConsole(state, action.level, action.text)
        case 'preview.reload':
            return { ...state, previewReloads: state.previewReloads + 1 }
    }
}
