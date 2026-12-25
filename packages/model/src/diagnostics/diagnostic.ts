import { TX_ERROR_CODES, type TxErrorCode } from './catalog.ts'

/** A 1-based line and a 1-based column in UTF-16 code units of a source file. */
export interface DiagnosticLocation {
    readonly file: string
    readonly line: number
    readonly column: number
}

/**
 * One diagnostic as TX reports it (CLI `--format json`, hosts, the session
 * API). Optional fields name the place in the author's program it concerns.
 */
export interface TxDiagnostic {
    readonly code: TxErrorCode
    readonly message: string
    readonly entryId?: string
    readonly location?: DiagnosticLocation
    readonly styleName?: string
    readonly propertyPath?: readonly string[]
    readonly variantPath?: readonly string[]
    readonly key?: string
    readonly candidate?: string
    readonly namespace?: string
    readonly tokenPath?: readonly string[]
    readonly themeId?: string
    readonly dependencyChain?: readonly string[]
    readonly suggestedResolution?: string
    readonly details?: Readonly<Record<string, unknown>>
}

/** The fields of a diagnostic besides its code and message. */
export type TxDiagnosticFields = Omit<TxDiagnostic, 'code' | 'message'>

/**
 * A failure that carries diagnostics. `diagnostic` is the first one, which
 * the message names; `diagnostics` lists every independent one in source
 * order.
 */
export class TxError extends Error {
    readonly code: TxErrorCode
    readonly diagnostic: TxDiagnostic
    readonly diagnostics: readonly TxDiagnostic[]

    constructor(
        code: TxErrorCode,
        message: string = TX_ERROR_CODES[code],
        fields: TxDiagnosticFields = {},
        rest: readonly TxDiagnostic[] = []
    ) {
        super(`${code}: ${message}`)
        this.name = 'TxError'
        this.code = code
        this.diagnostic = { code, message, ...fields }
        this.diagnostics = [this.diagnostic, ...rest]
    }

    /** One failure reporting several diagnostics; the first is the error's own. */
    static of(
        diagnostics: readonly [TxDiagnostic, ...TxDiagnostic[]]
    ): TxError {
        const [first, ...rest] = diagnostics
        const { code, message, ...fields } = first
        return new TxError(code, message, fields, rest)
    }
}

/** The error as a `TxError`: itself, or wrapped under `fallbackCode`. */
export function asTxError(
    error: unknown,
    fallbackCode: TxErrorCode = 'TX0001'
): TxError {
    if (error instanceof TxError) return error
    if (error instanceof Error)
        return new TxError(fallbackCode, error.message, {
            details: { stack: error.stack },
        })
    return new TxError(fallbackCode, String(error))
}

/** Throws a `TxError` unless the condition holds. */
export function invariant(
    condition: unknown,
    code: TxErrorCode,
    message?: string,
    fields: TxDiagnosticFields = {}
): asserts condition {
    if (!condition) throw new TxError(code, message, fields)
}

/**
 * Codes that inform and never stop a publication (keys-and-merging §7: a field
 * with no effect, a narrowing not certified; TX1214: a class the generated
 * types do not list; TX0009: types not prepared yet;
 * TX0010: an include that matches no file; TX1268: the root theme's mode
 * condition replaces a `@custom-variant dark`; TX1610: a linked package no
 * source imports; TX1611: committed package lock release failed; TX1908: entry classes a package does not ship).
 */
export const TX_INFO_CODES: ReadonlySet<TxErrorCode> = new Set<TxErrorCode>([
    'TX0009',
    'TX0010',
    'TX1212',
    'TX1213',
    'TX1214',
    'TX1268',
    'TX1610',
    'TX1611',
    'TX1908',
])

/** Whether a diagnostic stops a publication. */
export function isBlocking(diagnostic: TxDiagnostic): boolean {
    return !TX_INFO_CODES.has(diagnostic.code)
}
