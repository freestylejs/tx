/**
 * The lint plugin's one analysis (architecture §5, `@tailwind-x/eslint`): the frontend's `ModuleAnalysis` of the file ESLint
 * hands over, read for its diagnostics. The plugin never re-implements TX's grammar; a rule only chooses which of these
 * diagnostics it reports.
 */
import {
    EMBEDDED_EXTENSIONS,
    ModuleAnalyzer,
    sourceLanguage,
} from '@tailwind-x/frontend'
import type { TxErrorCode } from '@tailwind-x/model'

/** One frontend diagnostic: its code, its message and its UTF-16 range in the file's text. */
export interface LintDiagnostic {
    readonly code: TxErrorCode
    readonly message: string
    readonly start: number
    readonly end: number
}

/** The port the rules read: a file's TX diagnostics, a function of its name and text. */
export interface LintAnalysis {
    diagnostics(fileName: string, text: string): readonly LintDiagnostic[]
}

/** Every facade specifier names the package; a file without it holds no `tx` and so no TX diagnostic of a rule's. */
const FACADE_NAME = '@tailwind-x/core'

/** Whether the frontend reads `fileName`: a JavaScript or TypeScript module, or an embedded frontend's file. */
export function analyzable(fileName: string): boolean {
    const language = sourceLanguage(fileName)
    if (language !== undefined) return language !== 'dts'
    const extension = /\.[^./\\]+$/u.exec(fileName)?.[0]
    return extension !== undefined && EMBEDDED_EXTENSIONS.includes(extension)
}

/**
 * The frontend analysis, memoized: the last file answers the next rule on it without a second look, and the analyzer
 * keeps recent analyses by (file, content digest).
 */
export class FrontendLintAnalysis implements LintAnalysis {
    readonly #analyzer: ModuleAnalyzer
    #last: {
        readonly fileName: string
        readonly text: string
        readonly diagnostics: readonly LintDiagnostic[]
    } | null = null

    constructor(
        analyzer: ModuleAnalyzer = new ModuleAnalyzer({ capacity: 64 })
    ) {
        this.#analyzer = analyzer
    }

    diagnostics(fileName: string, text: string): readonly LintDiagnostic[] {
        const last = this.#last
        if (last && last.fileName === fileName && last.text === text)
            return last.diagnostics
        const diagnostics =
            analyzable(fileName) && text.includes(FACADE_NAME)
                ? this.#analyzer
                      .analyze(fileName, text)
                      .diagnostics.map(toLintDiagnostic)
                : []
        this.#last = { fileName, text, diagnostics }
        return diagnostics
    }
}

/** The range the frontend records in `details.range`; a diagnostic without one stands at the file's start. */
function toLintDiagnostic(diagnostic: {
    readonly code: TxErrorCode
    readonly message: string
    readonly details?: Readonly<Record<string, unknown>>
}): LintDiagnostic {
    const range = diagnostic.details?.range
    const [start, end] =
        Array.isArray(range) &&
        typeof range[0] === 'number' &&
        typeof range[1] === 'number'
            ? [range[0], range[1]]
            : [0, 0]
    return { code: diagnostic.code, message: diagnostic.message, start, end }
}
