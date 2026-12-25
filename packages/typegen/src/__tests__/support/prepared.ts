/**
 * The `.tx/` declarations prepared from the recorded fixtures, entry `app` on Tailwind 4.3.3 and entry `admin` on
 * 4.0.0: the reference entries (`@import "tailwindcss";`, Level 1's surface), or the token entries
 * (`token_entry.ts`, the composed state and its projection).
 */
import { Typegen, type TypegenFile, type TypegenOptions } from '../../index.ts'
import {
    type Edge,
    recordedAnswers,
    referenceTheme,
    summaryOf,
    tokenAnswers,
    tokenRecording,
    tokenTheme,
} from './fixtures.ts'

export type PreparedKind = 'reference' | 'tokens'

const prepared = new Map<string, readonly TypegenFile[]>()

function catalogueOf(typegen: Typegen, kind: PreparedKind, edge: Edge) {
    return kind === 'reference'
        ? typegen.catalogue(
              summaryOf(edge),
              recordedAnswers(edge),
              referenceTheme(edge)
          )
        : typegen.catalogue(
              tokenRecording(edge).summary,
              tokenAnswers(edge),
              tokenTheme(edge)
          )
}

export function preparedTypes(
    kind: PreparedKind = 'reference',
    options: TypegenOptions = {}
): readonly TypegenFile[] {
    const id = JSON.stringify([kind, options])
    const known = prepared.get(id)
    if (known) return known
    const typegen = new Typegen(options)
    const app = catalogueOf(typegen, kind, '4.3.3')
    const admin = catalogueOf(typegen, kind, '4.0.0')
    const files = [
        ...app.files,
        ...admin.files,
        ...typegen.entries({
            defaultEntry: 'app',
            entries: [
                { id: 'app', catalogue: app },
                { id: 'admin', catalogue: admin },
            ],
        }),
    ]
    prepared.set(id, files)
    return files
}
