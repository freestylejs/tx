import { AUTHORING_DIAGNOSTICS } from './catalog_authoring.ts'
import { CONTRACTS_DIAGNOSTICS } from './catalog_contracts.ts'
import { KEYS_DIAGNOSTICS } from './catalog_keys.ts'
import { PACKAGES_DIAGNOSTICS } from './catalog_packages.ts'
import { PROJECT_DIAGNOSTICS } from './catalog_project.ts'
import type { TxDiagnosticCatalogEntry } from './entry.ts'

const CATALOG = {
    ...PROJECT_DIAGNOSTICS,
    ...AUTHORING_DIAGNOSTICS,
    ...KEYS_DIAGNOSTICS,
    ...CONTRACTS_DIAGNOSTICS,
    ...PACKAGES_DIAGNOSTICS,
}

/** Every diagnostic code TX reports. */
export type TxErrorCode = keyof typeof CATALOG

type ValidatedCatalog = {
    readonly [Code in TxErrorCode]: TxDiagnosticCatalogEntry & {
        readonly code: Code
    }
}

/** The diagnostics catalogue, by code; each entry's `code` is its own key. */
export const TX_DIAGNOSTIC_CATALOG: Readonly<
    Record<TxErrorCode, TxDiagnosticCatalogEntry>
> = Object.freeze(CATALOG satisfies ValidatedCatalog)

/** Each code's title. */
export const TX_ERROR_CODES: Readonly<Record<TxErrorCode, string>> =
    Object.freeze(
        Object.fromEntries(
            Object.entries(TX_DIAGNOSTIC_CATALOG).map(([code, entry]) => [
                code,
                entry.title,
            ])
        ) as Record<TxErrorCode, string>
    )

/** Whether a string is a catalogue code. */
export function isTxErrorCode(code: string): code is TxErrorCode {
    return Object.hasOwn(TX_DIAGNOSTIC_CATALOG, code)
}
