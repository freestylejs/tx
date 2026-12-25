import { SourceText } from '@tailwind-x/frontend'
import type { Range } from '@tailwind-x/frontend'
import {
    isBlocking,
    type TxDiagnostic,
    type TxDiagnosticFields,
    type TxErrorCode,
} from '@tailwind-x/model'

/**
 * The diagnostics of one module, located in its source. The projection has the
 * source's length and newlines, so it locates offsets as the source would. A
 * spread style meets its own mistakes where it is declared and once per
 * spread: each is kept once.
 */
export class ModuleDiagnostics {
    readonly #file: string
    readonly #entryId: string
    readonly #text: SourceText
    readonly #list: TxDiagnostic[] = []
    readonly #seen = new Set<string>()

    constructor(file: string, projection: string, entryId: string) {
        this.#file = file
        this.#entryId = entryId
        this.#text = new SourceText(projection)
    }

    add(
        code: TxErrorCode,
        message: string,
        range: Range,
        fields: TxDiagnosticFields = {}
    ): void {
        // Keyed by code and place: a style checked where it is declared and again where it is spread (its candidate
        // then carries the spread's variants) is one mistake.
        const id = JSON.stringify([code, range])
        if (this.#seen.has(id)) return
        this.#seen.add(id)
        const { line, column } = this.#text.position(range[0])
        this.#list.push({
            code,
            message,
            entryId: this.#entryId,
            location: { file: this.#file, line, column },
            ...fields,
        })
    }

    get list(): readonly TxDiagnostic[] {
        return this.#list
    }

    /** Whether a blocking diagnostic (not an info) was reported. */
    get failed(): boolean {
        return this.#list.some(isBlocking)
    }
}
