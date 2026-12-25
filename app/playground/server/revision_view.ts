// What the observer hands over, read into exact playground shapes. The seam's
// own types are mirrored in observer_types.ts; the events still cross a
// boundary, so each is checked here before use: a value that is not what the
// seam documents is a `ReadError`, reported, never defaulted. Nothing here
// computes engine facts: it checks, relativizes paths and, for candidates,
// compares two committed revisions.
import path from 'node:path'
import type {
    DiagnosticInfo,
    EntryInfo,
    FailureInfo,
    ProjectInfo,
    StageInfo,
} from '../shared/protocol.ts'
import { readDiagnostic } from '../shared/protocol_read.ts'
import { Reader, ReadError } from '../shared/reader.ts'

/** One entry of a committed revision, as the dev server's plugin holds it. */
export interface EntryView {
    readonly entryId: string
    /** The entry's CSS file, project-relative. */
    readonly cssEntry: string
    readonly css: string
    readonly candidates: readonly string[]
    readonly tailwind: string
    readonly diagnostics: readonly DiagnosticInfo[]
}

export interface RevisionView {
    readonly entries: readonly EntryView[]
    readonly diagnostics: readonly DiagnosticInfo[]
    readonly stages: readonly StageInfo[]
    readonly wallMs: number
}

export type EndView =
    | {
          readonly status: 'committed'
          readonly n: number
          readonly wallMs: number
          readonly revision: RevisionView
      }
    | {
          readonly status: 'failed'
          readonly n: number
          readonly wallMs: number
          readonly failure: FailureInfo
          readonly committed: RevisionView | null
          readonly refused: RevisionView | null
      }

export interface StartView {
    readonly n: number
    readonly phase: 'start' | 'apply'
    readonly files: readonly string[]
}

/** Turns the engine's absolute paths into the project-relative ones the UI shows. */
export class ProjectPaths {
    readonly #root: string

    constructor(root: string) {
        this.#root = root
    }

    relative(file: string): string {
        const relative = path.relative(this.#root, file)
        return relative.startsWith('..') || path.isAbsolute(relative)
            ? file
            : relative.split(path.sep).join('/')
    }
}

export class ObservedReader {
    readonly #paths: ProjectPaths

    constructor(paths: ProjectPaths) {
        this.#paths = paths
    }

    start(value: unknown): StartView {
        const reader = Reader.of(value, 'start')
        return {
            n: reader.number('n'),
            phase: reader.literal('phase', ['start', 'apply'] as const),
            files: reader
                .child('files')
                .asArray((file) => this.#paths.relative(file.asString())),
        }
    }

    stage(value: unknown): StageInfo {
        return this.#stage(Reader.of(value, 'stage'))
    }

    types(value: unknown): number {
        return Reader.of(value, 'types').number('n')
    }

    end(value: unknown): EndView {
        const reader = Reader.of(value, 'end')
        const n = reader.number('n')
        const wallMs = reader.number('wallMs')
        switch (reader.tag('status')) {
            case 'committed':
                return {
                    status: 'committed',
                    n,
                    wallMs,
                    revision: this.#revision(reader.child('revision')),
                }
            case 'failed':
                return {
                    status: 'failed',
                    n,
                    wallMs,
                    failure: this.#failure(reader.child('failure')),
                    committed: reader.nullable('committed', (revision) =>
                        this.#revision(revision)
                    ),
                    refused: reader.nullable('refused', (revision) =>
                        this.#revision(revision)
                    ),
                }
            default:
                throw new ReadError('end.status must be committed or failed')
        }
    }

    #stage(reader: Reader): StageInfo {
        return {
            stage: reader.string('stage'),
            ms: reader.number('ms'),
            notes: reader.child('notes').asRecord((note) => {
                try {
                    return note.asNumber()
                } catch {
                    return note.asString()
                }
            }),
        }
    }

    #diagnostic(reader: Reader): DiagnosticInfo {
        const read = readDiagnostic(reader)
        const { location } = read
        return location
            ? {
                  ...read,
                  location: {
                      ...location,
                      file: this.#paths.relative(location.file),
                  },
              }
            : read
    }

    #diagnostics(reader: Reader): DiagnosticInfo[] {
        return reader.asArray((item) => this.#diagnostic(item))
    }

    #failure(reader: Reader): FailureInfo {
        switch (reader.tag('kind')) {
            case 'diagnostics':
                return {
                    kind: 'diagnostics',
                    diagnostics: this.#diagnostics(reader.child('diagnostics')),
                }
            case 'error':
                return { kind: 'error', message: reader.string('message') }
            default:
                throw new ReadError('failure.kind must be diagnostics or error')
        }
    }

    #entry(reader: Reader): EntryView {
        return {
            entryId: reader.string('id'),
            cssEntry: this.#paths.relative(reader.string('cssEntry')),
            css: reader.string('css'),
            candidates: reader.strings('candidates'),
            tailwind: reader.string('tailwind'),
            diagnostics: this.#diagnostics(reader.child('diagnostics')),
        }
    }

    #revision(reader: Reader): RevisionView {
        return {
            entries: reader
                .child('entries')
                .asArray((entry) => this.#entry(entry)),
            diagnostics: this.#diagnostics(reader.child('diagnostics')),
            stages: reader
                .child('stages')
                .asArray((stage) => this.#stage(stage)),
            wallMs: reader.number('wallMs'),
        }
    }
}

/** The committed project the UI shows, from a revision and the one committed before it. */
export function projectOf(
    n: number,
    revision: RevisionView,
    previous: RevisionView | null
): ProjectInfo {
    const entries = revision.entries.map((entry): EntryInfo => {
        const before = previous?.entries.find(
            (candidate) => candidate.entryId === entry.entryId
        )
        const had = new Set(before?.candidates ?? [])
        const has = new Set(entry.candidates)
        return {
            entryId: entry.entryId,
            cssEntry: entry.cssEntry,
            tailwind: entry.tailwind,
            candidates: [...entry.candidates],
            cssBytes: Buffer.byteLength(entry.css),
            delta:
                previous === null
                    ? null
                    : {
                          additions: entry.candidates.filter(
                              (candidate) => !had.has(candidate)
                          ),
                          removals: (before?.candidates ?? []).filter(
                              (candidate) => !has.has(candidate)
                          ),
                      },
            diagnostics: [...entry.diagnostics],
        }
    })
    return { n, entries }
}
