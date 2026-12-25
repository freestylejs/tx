/**
 * The diagnostics of one analysis: each rejection names its catalogue code and the place in the file it concerns.
 */
import type {
    TxDiagnostic,
    TxDiagnosticFields,
    TxErrorCode,
} from '@tailwind-x/model'
import type { SourceText } from '../source_text.ts'
import type { AnalysisProblem, Range } from './module_analysis.ts'

interface Entry {
    readonly range: Range
    readonly diagnostic: TxDiagnostic
}

/** Collects the diagnostics of one file; `list()` gives them in source order. */
export class AnalysisDiagnostics {
    readonly #fileName: string
    readonly #source: SourceText
    readonly #entries: Entry[] = []

    constructor(fileName: string, source: SourceText) {
        this.#fileName = fileName
        this.#source = source
    }

    report(
        code: TxErrorCode,
        range: Range,
        message: string,
        fields: TxDiagnosticFields = {}
    ): void {
        const { line, column } = this.#source.position(range[0])
        this.#entries.push({
            range,
            diagnostic: {
                code,
                message,
                ...fields,
                location: { file: this.#fileName, line, column },
                details: { ...fields.details, range: [range[0], range[1]] },
            },
        })
    }

    /** In source order; diagnostics at the same place keep the order they were reported in. */
    list(): readonly TxDiagnostic[] {
        return this.#sorted().map((entry) => entry.diagnostic)
    }

    /** Every diagnostic in source order, held back as problems. */
    problems(): readonly AnalysisProblem[] {
        return this.#sorted().map((entry) => ({
            code: entry.diagnostic.code,
            message: entry.diagnostic.message,
            range: entry.range,
        }))
    }

    #sorted(): readonly Entry[] {
        return this.#entries.toSorted(
            (left, right) => left.range[0] - right.range[0]
        )
    }
}
