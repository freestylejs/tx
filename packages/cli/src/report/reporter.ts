import { compareUtf8, isBlocking, type TxDiagnostic } from '@tailwind-x/model'
import type { CliIo } from '../io.ts'
import {
    type ExplainAnswer,
    explainLines,
    explainSkippedNote,
} from './explain_report.ts'
import { portableDetails, portableText, relativeFile } from './portable.ts'

/**
 * Run reports (integrations guide, "Output formats"): `line` (one diagnostic per line, the shape compilers and editors
 * parse), `json` (one document on stdout that validates against `diagnostics.schema.json`), and `pretty` for a
 * terminal. Every format lists the diagnostics by file, then line and column, with project-relative paths. Progress
 * and stage lines go to stderr.
 */
export type ReportFormat = 'pretty' | 'line' | 'json'

export const REPORT_FORMATS: readonly ReportFormat[] = [
    'pretty',
    'line',
    'json',
]

export type ReportCommand = 'check' | 'build' | 'prepare' | 'package'

export interface EntryReport {
    readonly id: string
    readonly status: 'ok' | 'error'
    /** The classes the entry's CSS was built for; absent for a run that builds no CSS (`tx prepare`). */
    readonly candidates?: number
}

export interface RunReport {
    readonly command: ReportCommand
    readonly version: string
    readonly root: string
    readonly elapsedMs: number
    readonly scope: {
        readonly entries: readonly string[]
        readonly all: boolean
    }
    readonly entries: readonly EntryReport[]
    readonly diagnostics: readonly TxDiagnostic[]
    /** The file a diagnostic without a location is reported at (the config file). */
    readonly fallbackFile: string | null
    /** The cycle of `tx check --watch` or `tx package --watch` this report is; absent for a one-shot run. */
    readonly cycle?: number
    /** `tx check --explain` answers. */
    readonly explain?: readonly ExplainAnswer[]
    /** `--explain` was asked but the check has errors: the entries that have them. */
    readonly explainSkipped?: { readonly entries: readonly string[] }
    /**
     * `tx package`: each published entry, its digest and where it is (pretty output, and the line layout of a watch
     * cycle; json keeps the schema).
     */
    readonly packaged?: readonly {
        readonly entry: string
        readonly digest: string
        readonly path: string
    }[]
}

export interface Reporter {
    report(run: RunReport): void
}

/** An include that matches no file: `pretty` prints it on stderr before the progress view. */
const STDERR_IN_PRETTY: ReadonlySet<string> = new Set(['TX0010'])

const severityOf = (diagnostic: TxDiagnostic) =>
    isBlocking(diagnostic) ? 'error' : 'warning'

const singleLine = (text: string) => text.replace(/\r?\n/gu, '\\n')

const count = (value: number, noun: string) =>
    `${value} ${noun}${value === 1 ? '' : 's'}`

/**
 * The run's diagnostics, each once, listed by file, then line and column; a diagnostic without a location (the
 * config, the project) comes first, in the order reported.
 */
export function orderedDiagnostics(run: RunReport): TxDiagnostic[] {
    const seen = new Set<string>()
    const unique = run.diagnostics.filter((diagnostic) => {
        const key = JSON.stringify([
            diagnostic.code,
            diagnostic.location ?? null,
            diagnostic.message,
        ])
        if (seen.has(key)) return false
        seen.add(key)
        return true
    })
    const place = (diagnostic: TxDiagnostic) =>
        diagnostic.location
            ? relativeFile(run.root, diagnostic.location.file)
            : null
    return unique
        .map((diagnostic, index) => ({ diagnostic, index }))
        .sort((left, right) => {
            const a = place(left.diagnostic)
            const b = place(right.diagnostic)
            if (a === null || b === null)
                return a === b ? left.index - right.index : a === null ? -1 : 1
            const la = left.diagnostic.location!
            const lb = right.diagnostic.location!
            return (
                compareUtf8(a, b) ||
                la.line - lb.line ||
                la.column - lb.column ||
                left.index - right.index
            )
        })
        .map(({ diagnostic }) => diagnostic)
}

function prefixOf(run: RunReport, diagnostic: TxDiagnostic): string {
    const location = diagnostic.location
    if (location)
        return `${relativeFile(run.root, location.file)}:${location.line}:${location.column}`
    return run.fallbackFile ? relativeFile(run.root, run.fallbackFile) : 'tx'
}

/** A diagnostic's `line` lines: the diagnostic, then its fix. */
function diagnosticLines(run: RunReport, diagnostic: TxDiagnostic): string[] {
    const prefix = prefixOf(run, diagnostic)
    const text = (value: string) => singleLine(portableText(value, run.root))
    return [
        `${prefix}: ${severityOf(diagnostic)} ${diagnostic.code}: ${text(diagnostic.message)}`,
        ...(diagnostic.suggestedResolution
            ? [
                  `${prefix}: fix ${diagnostic.code}: ${text(diagnostic.suggestedResolution)}`,
              ]
            : []),
    ]
}

/** The `line` body: diagnostics, explain notes, then the summary. `shown` are the diagnostics printed here. */
function lineBody(
    run: RunReport,
    all: readonly TxDiagnostic[],
    shown: readonly TxDiagnostic[]
): string[] {
    const lines = shown.flatMap((diagnostic) =>
        diagnosticLines(run, diagnostic)
    )
    lines.push(...explainLines(run.explain ?? []))
    if (run.explainSkipped)
        lines.push(
            `tx: note: ${explainSkippedNote(run.explainSkipped.entries)}`
        )
    const errors = all.filter(isBlocking).length
    const warnings = all.length - errors
    const cycle = run.cycle === undefined ? '' : `cycle ${run.cycle}: `
    lines.push(
        errors === 0 && warnings === 0
            ? `tx: ${cycle}ok`
            : `tx: ${cycle}${count(errors, 'error')}, ${count(warnings, 'warning')}`
    )
    return lines
}

/** One line per packaged entry: `packaged <entry>: <digest> -> <path>`. */
const packagedLines = (run: RunReport): string[] =>
    (run.packaged ?? []).map(
        (item) => `packaged ${item.entry}: ${item.digest} -> ${item.path}`
    )

export class LineReporter implements Reporter {
    readonly #io: CliIo

    constructor(io: CliIo) {
        this.#io = io
    }

    report(run: RunReport): void {
        const all = orderedDiagnostics(run)
        // A watch cycle says what it wrote before its summary.
        const packaged = run.cycle === undefined ? [] : packagedLines(run)
        this.#io.stdout(
            `${[...packaged, ...lineBody(run, all, all)].join('\n')}\n`
        )
    }
}

/**
 * A terminal report: an include that matches no file on stderr first, so it stays visible; then one progress line per
 * entry, then the line body.
 */
export class PrettyReporter implements Reporter {
    readonly #io: CliIo

    constructor(io: CliIo) {
        this.#io = io
    }

    report(run: RunReport): void {
        const all = orderedDiagnostics(run)
        const early = all.filter((item) => STDERR_IN_PRETTY.has(item.code))
        if (early.length > 0)
            this.#io.stderr(
                `${early.flatMap((item) => diagnosticLines(run, item)).join('\n')}\n`
            )
        const progress = run.entries.map(
            (entry) =>
                `tx ${run.command} ${entry.id}: ${entry.status}${entry.candidates === undefined ? '' : `, ${entry.candidates} classes`}`
        )
        const packaged = packagedLines(run)
        const body = lineBody(
            run,
            all,
            all.filter((item) => !STDERR_IN_PRETTY.has(item.code))
        )
        this.#io.stdout(`${[...progress, ...packaged, ...body].join('\n')}\n`)
    }
}

/** The `json` document of a run (format 1, `diagnostics.schema.json`). */
export function reportDocument(run: RunReport): Record<string, unknown> {
    const diagnostics = orderedDiagnostics(run)
    return {
        format: 1,
        tool: 'tailwind-x',
        version: run.version,
        command: run.command,
        ok: !diagnostics.some(isBlocking),
        elapsedMs: Math.max(0, Math.round(run.elapsedMs)),
        ...(run.cycle === undefined ? {} : { cycle: run.cycle }),
        ...(run.explain ? { explain: run.explain } : {}),
        ...(run.explainSkipped
            ? {
                  explainSkipped: {
                      reason: 'errors',
                      entries: run.explainSkipped.entries,
                  },
              }
            : {}),
        scope: run.scope,
        entries: run.entries.map((entry) => ({
            id: entry.id,
            status: entry.status,
            ...(entry.candidates === undefined
                ? {}
                : { candidates: entry.candidates }),
            projectionMode: 'complete',
        })),
        diagnostics: diagnostics.map((diagnostic) => {
            const details = portableDetails(diagnostic)
            return {
                code: diagnostic.code,
                severity: severityOf(diagnostic),
                message: portableText(diagnostic.message, run.root),
                ...(diagnostic.entryId ? { entryId: diagnostic.entryId } : {}),
                ...(diagnostic.location
                    ? {
                          location: {
                              file: relativeFile(
                                  run.root,
                                  diagnostic.location.file
                              ),
                              line: diagnostic.location.line,
                              column: diagnostic.location.column,
                          },
                      }
                    : run.fallbackFile
                      ? {
                            location: {
                                file: relativeFile(run.root, run.fallbackFile),
                            },
                        }
                      : {}),
                ...(diagnostic.suggestedResolution
                    ? {
                          fix: portableText(
                              diagnostic.suggestedResolution,
                              run.root
                          ),
                      }
                    : {}),
                explain: `tx explain ${diagnostic.code}`,
                ...(details ? { details } : {}),
            }
        }),
    }
}

export class JsonReporter implements Reporter {
    readonly #io: CliIo

    constructor(io: CliIo) {
        this.#io = io
    }

    report(run: RunReport): void {
        this.#io.stdout(`${JSON.stringify(reportDocument(run))}\n`)
    }
}

export function reporterFor(format: ReportFormat, io: CliIo): Reporter {
    if (format === 'json') return new JsonReporter(io)
    if (format === 'line') return new LineReporter(io)
    return new PrettyReporter(io)
}
