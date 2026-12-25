/**
 * Every form's case table (`support/forms`) against the types prepared from the recorded summaries (entry `app` on
 * Tailwind 4.3.3, entry `admin` on 4.0.0; the token entry's for the token table): the accepted writes type-check, and
 * each rejection's `@ts-expect-error` is used. `forms_live.test.ts` runs the same modules through the real session, beside the compiler's codes.
 */
import { describe, expect, test } from 'vitest'
import { FORMS, formFiles } from './support/forms/index.ts'
import { preparedTypes } from './support/prepared.ts'
import { typeCheck } from './support/type_check.ts'

/** The modules of one entry's copy, under their own directory so the two copies never share a path. */
const under = (files: Record<string, string>, directory: string) =>
    Object.fromEntries(
        Object.entries(files).map(([file, text]) => [
            `${directory}/${file}`,
            text,
        ])
    )

describe('compiler ⇔ types case tables, recorded types', () => {
    for (const [name, cases] of Object.entries(FORMS))
        test(`${name}, on both edges: the accepted writes type-check; each rejection is an error`, () => {
            const { diagnostics } = typeCheck(
                preparedTypes(cases.tokens === true ? 'tokens' : 'reference'),
                {
                    ...under(formFiles(cases), 'app'),
                    ...under(
                        formFiles(cases, '@tailwind-x/core/entries/admin'),
                        'admin'
                    ),
                }
            )
            expect(diagnostics).toEqual([])
        }, 120_000)
})
