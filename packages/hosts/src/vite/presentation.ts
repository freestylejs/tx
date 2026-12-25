import { TxError } from '@tailwind-x/model'
import { formatDiagnostics, locationOf } from '../diagnostics.ts'

/** The bytes a file's code frame shows, or `undefined` to read it from the disk. */
export type SourceReader = (file: string) => string | undefined

/**
 * A TX error as Vite presents it, printed by the session's `formatDiagnostics`: the message is the first diagnostic's
 * line (`TX1201: …`), `frame` is the rest (where each diagnostic is, its code frame, its resolution), and `id` and
 * `loc` name the first located diagnostic. Vite frames an error itself only when it has no `frame`, so the frame
 * always shows the bytes `read` gives: a Frame's batch bytes for a file in the batch, never the disk's.
 */
export class ErrorPresenter {
    readonly #root: () => string
    readonly #read: SourceReader | undefined

    constructor(root: () => string, read?: SourceReader) {
        this.#root = root
        this.#read = read
    }

    present(error: unknown): Error {
        if (!(error instanceof TxError))
            return new Error(formatDiagnostics(error, this.#root()))
        const [headline, ...detail] = formatDiagnostics(
            error,
            this.#root(),
            '',
            this.#read
        ).split('\n')
        const failure = new Error(headline)
        if (detail.length > 0)
            Object.assign(failure, { frame: detail.join('\n') })
        const location = locationOf(error)
        if (location !== undefined)
            Object.assign(failure, {
                id: location.file,
                loc: {
                    file: location.file,
                    line: location.line,
                    column: location.column,
                },
            })
        return failure
    }
}
