import { isBlocking, type TxDiagnostic } from '@tailwind-x/model'
import type { CliIo } from '../../io.ts'
import { portableText, relativeFile } from '../../report/portable.ts'

/** What `tx init` did: the text report and the terminal panel show the same facts. */
export interface InitOutcome {
    readonly root: string
    readonly filesCreated: readonly string[]
    readonly filesUpdated: readonly string[]
    readonly preparation: {
        readonly status: 'prepared' | 'failed'
        /** The preparation's diagnostics (warnings, or what stopped it) in the `line` layout. */
        readonly lines: readonly string[]
    }
    readonly nextSteps: readonly string[]
    /** Lines TX prints but does not apply: the project script, script order. */
    readonly advice: readonly string[]
}

/** A diagnostic in the `line` layout (integrations guide, "Output formats"): the diagnostic, then its fix. */
export function diagnosticLines(
    root: string,
    diagnostic: TxDiagnostic,
    fallbackFile: string
): readonly string[] {
    const location = diagnostic.location
    const prefix = location
        ? `${relativeFile(root, location.file)}:${location.line}:${location.column}`
        : relativeFile(root, fallbackFile)
    const text = (value: string) =>
        portableText(value, root).replace(/\r?\n/gu, '\\n')
    const severity = isBlocking(diagnostic) ? 'error' : 'warning'
    return [
        `${prefix}: ${severity} ${diagnostic.code}: ${text(diagnostic.message)}`,
        ...(diagnostic.suggestedResolution
            ? [
                  `${prefix}: fix ${diagnostic.code}: ${text(diagnostic.suggestedResolution)}`,
              ]
            : []),
    ]
}

const listed = (title: string, items: readonly string[]) =>
    items.length === 0 ? [] : [title, ...items.map((item) => `  ${item}`)]

/** The lines of a finished `tx init`. */
export function initLines(outcome: InitOutcome): readonly string[] {
    return [
        `initialized TX project at ${outcome.root}`,
        ...outcome.filesCreated.map((file) => `  created ${file}`),
        ...outcome.filesUpdated.map((file) => `  updated ${file}`),
        outcome.preparation.status === 'prepared'
            ? 'types prepared in .tx/'
            : 'types not prepared:',
        ...outcome.preparation.lines.map((line) => `  ${line}`),
        ...(outcome.nextSteps.length === 0
            ? []
            : [
                  'next steps:',
                  ...outcome.nextSteps.map(
                      (step, index) => `  ${index + 1}. ${step}`
                  ),
              ]),
        ...listed('advice:', outcome.advice),
    ]
}

/** How `tx init` reports: the text report here; the terminal panel (the TUI) implements the same port. */
export interface InitReporter {
    /** Shown before the questions (the panel draws first, so a prompt is drawn below it). */
    start(): Promise<void>
    done(outcome: InitOutcome): Promise<void>
    /** Init stopped before it wrote anything: a refused config, a cancelled prompt. */
    stopped(lines: readonly string[]): Promise<void>
}

export class InitTextReporter implements InitReporter {
    readonly #io: CliIo

    constructor(io: CliIo) {
        this.#io = io
    }

    start(): Promise<void> {
        return Promise.resolve()
    }

    done(outcome: InitOutcome): Promise<void> {
        this.#io.stdout(`${initLines(outcome).join('\n')}\n`)
        return Promise.resolve()
    }

    stopped(lines: readonly string[]): Promise<void> {
        this.#io.stderr(`${lines.join('\n')}\n`)
        return Promise.resolve()
    }
}
