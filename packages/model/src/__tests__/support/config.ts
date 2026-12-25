import { normalizeConfig } from '../../config/index.ts'
import { TxError, type TxDiagnostic } from '../../diagnostics/diagnostic.ts'

/** `key: message` of each problem, in order; `[]` when the config is valid. */
export function problemsOf(raw: unknown): readonly string[] {
    return diagnosticsOf(raw).map(
        (diagnostic) =>
            `${String(diagnostic.details?.key)}: ${diagnostic.message}`
    )
}

export function diagnosticsOf(raw: unknown): readonly TxDiagnostic[] {
    try {
        normalizeConfig(raw)
        return []
    } catch (error) {
        if (!(error instanceof TxError)) throw error
        return error.diagnostics
    }
}

export const ENTRY = { css: './src/app.css', include: ['src/**/*.tsx'] }
export const SINGLE = { entries: { app: ENTRY } }
