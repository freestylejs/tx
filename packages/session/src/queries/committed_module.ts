import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import type { Revision } from '../session_options.ts'
import { type ResidualModule, residualOf } from '../transform/residual.ts'

/**
 * The residual of a module of the committed revision (architecture §12) and its source map back to the file
 * (`map` null when the residual is the file's own bytes), or `null` when no entry compiles it. `code`, when given, must
 * be the committed bytes (TX0001 otherwise).
 */
export function committedResidual(
    root: string,
    committed: Revision | null,
    file: string,
    code?: string
): ResidualModule | null {
    for (const entry of committed?.entries.values() ?? []) {
        const text = entry.texts.get(file)
        const program = entry.program.files.get(file)
        if (text === undefined || !program) continue
        if (code !== undefined && code !== text)
            throw new TxError(
                'TX0001',
                `${path.relative(root, file)} changed after the committed revision read it`,
                { location: { file, line: 1, column: 1 } }
            )
        return residualOf(file, text, program)
    }
    return null
}
