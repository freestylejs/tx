/**
 * The TypeScript legs of I8: the rendered declarations and every form table's modules compile on tsgo 7.0.2,
 * TS 6.0.2, TS 5.9.3 (the latest 5.x) and TS 5.0.4 (the oldest supported), on both edges. Each leg checks two projects: the
 * reference entries with every table but the token table, and the token entries with the token table. A form that
 * cannot compile on a leg is either fixed in the rendered types or listed below with its reason.
 */
import { describe, expect, test } from 'vitest'
import ts50 from 'typescript5.0'
import ts59 from 'typescript5.9'
import { FORMS, formFiles } from './support/forms/index.ts'
import { preparedTypes } from './support/prepared.ts'
import {
    apiChecker,
    type Checker,
    TS6,
    tsgoChecker,
    type TypeScriptApi,
    typeCheck,
} from './support/type_check.ts'

const CHECKERS: readonly Checker[] = [
    tsgoChecker(),
    TS6,
    // The 5.x APIs are the same surface as 6.0's for createProgram and diagnostics; their declarations differ only in
    // members a check does not read.
    apiChecker('TypeScript 5.9.3', ts59 as unknown as TypeScriptApi),
    apiChecker('TypeScript 5.0.4', ts50 as unknown as TypeScriptApi),
]

/** The modules of one entry's copy, under their own directory so the two copies never share a path. */
const under = (files: Record<string, string>, directory: string) =>
    Object.fromEntries(
        Object.entries(files).map(([file, text]) => [
            `${directory}/${file}`,
            text,
        ])
    )

function project(tokens: boolean): Record<string, string> {
    const files: Record<string, string> = {}
    for (const [name, cases] of Object.entries(FORMS)) {
        if ((cases.tokens === true) !== tokens) continue
        Object.assign(
            files,
            under(formFiles(cases), `app/${name}`),
            under(
                formFiles(cases, '@tailwind-x/core/entries/admin'),
                `admin/${name}`
            )
        )
    }
    return files
}

describe.each(CHECKERS)('$name', (checker) => {
    test('the reference entries and every form table but tokens', () => {
        expect(
            typeCheck(preparedTypes('reference'), project(false), checker)
                .diagnostics
        ).toEqual([])
    }, 240_000)

    test('the token entries and the token table', () => {
        expect(
            typeCheck(preparedTypes('tokens'), project(true), checker)
                .diagnostics
        ).toEqual([])
    }, 240_000)
})
