// The protocol's parsers: each turns a frame that crossed a boundary into an
// exact message, or throws a `ReadError` naming what is wrong. A frame the
// protocol does not define is an error, never a default.
import {
    type CandidateDelta,
    type ClientMessage,
    type DiagnosticInfo,
    type EditorTypesInfo,
    EDITABLE_FILE,
    type EngineInfo,
    type EntryInfo,
    type FailureInfo,
    type FileChange,
    type FileMap,
    type InstalledInfo,
    type PreviewMessage,
    type ProjectInfo,
    type RevisionInfo,
    type ServerMessage,
    type StageInfo,
    type TailwindRelease,
} from './protocol.ts'
import { Reader, ReadError } from './reader.ts'

const LEVELS = ['log', 'info', 'warn', 'error', 'debug'] as const
const ROLES = ['floor', 'latest', 'tested'] as const
const PHASES = ['start', 'apply'] as const

export function readEditorTypes(reader: Reader): EditorTypesInfo {
    return {
        files: readFileMap(reader.child('files')),
        paths: reader
            .child('paths')
            .asRecord((target) => target.asArray((path) => path.asString())),
    }
}

export function readFileMap(reader: Reader): FileMap {
    return reader.stringRecord()
}

function readVersion(reader: Reader): 1 {
    return reader.literal('v', [1] as const)
}

/** A file path a client names: an editable project file, never outside the project. */
export function readProjectFile(reader: Reader, key: string): string {
    const file = reader.string(key)
    if (!EDITABLE_FILE.test(file) || file.includes('..'))
        throw new ReadError(
            `${reader.path}.${key} is not an editable project file`
        )
    return file
}

export function readChange(change: Reader): FileChange {
    const file = readProjectFile(change, 'file')
    return change.has('deleted')
        ? { file, deleted: change.child('deleted').asTrue() }
        : { file, content: change.string('content') }
}

export function readClientMessage(reader: Reader): ClientMessage {
    readVersion(reader)
    switch (reader.tag()) {
        case 'session.open':
            return {
                v: 1,
                type: 'session.open',
                tailwind: reader.string('tailwind'),
                files: readFileMap(reader.child('files')),
            }
        case 'files.patch':
            return {
                v: 1,
                type: 'files.patch',
                changes: reader.child('changes').asArray(readChange),
            }
        case 'css.get':
            return { v: 1, type: 'css.get', entryId: reader.string('entryId') }
        case 'module.get':
            return {
                v: 1,
                type: 'module.get',
                file: readProjectFile(reader, 'file'),
            }
        case 'session.close':
            return { v: 1, type: 'session.close' }
        default:
            throw new ReadError(`${reader.path}.type is not a client message`)
    }
}

function readStage(reader: Reader): StageInfo {
    return {
        stage: reader.string('stage'),
        ms: reader.number('ms'),
        notes: reader.child('notes').asRecord((note) => readNote(note)),
    }
}

function readNote(reader: Reader): string | number {
    try {
        return reader.asNumber()
    } catch {
        return reader.asString()
    }
}

type Writable<T> = { -readonly [K in keyof T]: T[K] }

export function readDiagnostic(reader: Reader): DiagnosticInfo {
    const info: Writable<DiagnosticInfo> = {
        code: reader.string('code'),
        message: reader.string('message'),
    }
    const entryId = reader.optionalString('entryId')
    if (entryId !== undefined) info.entryId = entryId
    const location = reader.optionalChild('location')
    if (location)
        info.location = {
            file: location.string('file'),
            line: location.number('line'),
            column: location.number('column'),
        }
    const styleName = reader.optionalString('styleName')
    if (styleName !== undefined) info.styleName = styleName
    const key = reader.optionalString('key')
    if (key !== undefined) info.key = key
    const candidate = reader.optionalString('candidate')
    if (candidate !== undefined) info.candidate = candidate
    const propertyPath = reader.optionalStrings('propertyPath')
    if (propertyPath !== undefined) info.propertyPath = propertyPath
    const variantPath = reader.optionalStrings('variantPath')
    if (variantPath !== undefined) info.variantPath = variantPath
    const tokenPath = reader.optionalStrings('tokenPath')
    if (tokenPath !== undefined) info.tokenPath = tokenPath
    const suggestedResolution = reader.optionalString('suggestedResolution')
    if (suggestedResolution !== undefined)
        info.suggestedResolution = suggestedResolution
    return info
}

function readFailure(reader: Reader): FailureInfo {
    switch (reader.tag('kind')) {
        case 'diagnostics':
            return {
                kind: 'diagnostics',
                diagnostics: reader
                    .child('diagnostics')
                    .asArray(readDiagnostic),
            }
        case 'error':
            return { kind: 'error', message: reader.string('message') }
        default:
            throw new ReadError(`${reader.path}.kind is not a failure`)
    }
}

function readRevision(reader: Reader): RevisionInfo {
    const base = {
        n: reader.number('n'),
        phase: reader.literal('phase', PHASES),
        files: reader.strings('files'),
        wallMs: reader.number('wallMs'),
        stages: reader.child('stages').asArray(readStage),
    }
    switch (reader.tag('status')) {
        case 'committed':
            return {
                ...base,
                status: 'committed',
                diagnostics: reader
                    .child('diagnostics')
                    .asArray(readDiagnostic),
            }
        case 'failed':
            return {
                ...base,
                status: 'failed',
                failure: readFailure(reader.child('failure')),
            }
        default:
            throw new ReadError(`${reader.path}.status is not a status`)
    }
}

function readDelta(reader: Reader): CandidateDelta {
    return {
        additions: reader.strings('additions'),
        removals: reader.strings('removals'),
    }
}

function readEntry(reader: Reader): EntryInfo {
    return {
        entryId: reader.string('entryId'),
        cssEntry: reader.string('cssEntry'),
        tailwind: reader.string('tailwind'),
        candidates: reader.strings('candidates'),
        cssBytes: reader.number('cssBytes'),
        delta: reader.nullable('delta', readDelta),
        diagnostics: reader.child('diagnostics').asArray(readDiagnostic),
    }
}

function readProject(reader: Reader): ProjectInfo {
    return {
        n: reader.number('n'),
        entries: reader.child('entries').asArray(readEntry),
    }
}

function readEngine(reader: Reader): EngineInfo {
    return {
        key: reader.string('key'),
        commit: reader.string('commit'),
        dirty: reader.boolean('dirty'),
        version: reader.string('version'),
    }
}

function readRelease(reader: Reader): TailwindRelease {
    return {
        version: reader.string('version'),
        roles: reader.child('roles').asArray((role) => role.asLiteral(ROLES)),
    }
}

function readInstalled(reader: Reader): InstalledInfo {
    return {
        tailwindcss: reader.string('tailwindcss'),
        oxide: reader.string('oxide'),
        vite: reader.string('vite'),
    }
}

export function readServerMessage(reader: Reader): ServerMessage {
    readVersion(reader)
    switch (reader.tag()) {
        case 'hello':
            return {
                v: 1,
                type: 'hello',
                engine: readEngine(reader.child('engine')),
                releases: reader.child('releases').asArray(readRelease),
                releaseSource: reader.literal('releaseSource', [
                    'registry',
                    'tested-only',
                ] as const),
                defaultTailwind: reader.string('defaultTailwind'),
            }
        case 'session.progress': {
            const detail = reader.optionalString('detail')
            return {
                v: 1,
                type: 'session.progress',
                step: reader.string('step'),
                ...(detail === undefined ? {} : { detail }),
            }
        }
        case 'session.ready':
            return {
                v: 1,
                type: 'session.ready',
                previewUrl: reader.string('previewUrl'),
                installed: readInstalled(reader.child('installed')),
                readyMs: reader.number('readyMs'),
            }
        case 'revision.start':
            return {
                v: 1,
                type: 'revision.start',
                n: reader.number('n'),
                phase: reader.literal('phase', PHASES),
                files: reader.strings('files'),
            }
        case 'revision.stage':
            return {
                v: 1,
                type: 'revision.stage',
                n: reader.nullable('n', (n) => n.asNumber()),
                stage: readStage(reader.child('stage')),
            }
        case 'revision':
            return {
                v: 1,
                type: 'revision',
                revision: readRevision(reader.child('revision')),
                project: reader.nullable('project', readProject),
            }
        case 'types':
            return {
                v: 1,
                type: 'types',
                n: reader.number('n'),
                files: readFileMap(reader.child('files')),
            }
        case 'css':
            return {
                v: 1,
                type: 'css',
                entryId: reader.string('entryId'),
                committed: reader.string('committed'),
                delivered: reader.string('delivered'),
                served: reader.string('served'),
            }
        case 'module':
            return {
                v: 1,
                type: 'module',
                file: reader.string('file'),
                source: reader.string('source'),
                code: reader.nullable('code', (code) => code.asString()),
                error: reader.nullable('error', (error) => error.asString()),
            }
        case 'session.error':
            return {
                v: 1,
                type: 'session.error',
                code: reader.string('code'),
                message: reader.string('message'),
            }
        default:
            throw new ReadError(`${reader.path}.type is not a server message`)
    }
}

export function readPreviewMessage(reader: Reader): PreviewMessage {
    reader.literal('source', ['tx-playground-preview'] as const)
    switch (reader.tag('kind')) {
        case 'console':
            return {
                source: 'tx-playground-preview',
                kind: 'console',
                level: reader.literal('level', LEVELS),
                text: reader.string('text'),
            }
        case 'hmr':
            return {
                source: 'tx-playground-preview',
                kind: 'hmr',
                event: reader.literal('event', [
                    'update',
                    'full-reload',
                    'error',
                ] as const),
                text: reader.string('text'),
            }
        case 'ready':
            return {
                source: 'tx-playground-preview',
                kind: 'ready',
                href: reader.string('href'),
            }
        default:
            throw new ReadError(`${reader.path}.kind is not a preview message`)
    }
}
