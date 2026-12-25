/** One diagnostic of the catalogue: what `tx explain` prints and the reference documents. */
export interface TxDiagnosticCatalogEntry {
    readonly code: string
    readonly title: string
    readonly summary: string
    readonly causes: readonly string[]
    readonly fix: string
    readonly example?: { readonly wrong: string; readonly right: string }
    readonly guide?: string
    readonly reserved?: string
}
