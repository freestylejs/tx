/**
 * `dynamicValues.mode: "forbid"` in the types (I8 with the compiler's TX1305): with `variables: false` no key is a
 * dynamic key, so `tx.css.variable()` takes none and no key takes a variable's ref. No variable probe is planned, and
 * the mode is part of the layer's id; the default layer keeps the id it had.
 */
import { describe, expect, test } from 'vitest'
import { Typegen } from '../index.ts'
import {
    EDGES,
    recordedAnswers,
    referenceTheme,
    summaryOf,
} from './support/fixtures.ts'

const catalogueOf = (edge: (typeof EDGES)[number], typegen: Typegen) =>
    typegen.catalogue(
        summaryOf(edge),
        recordedAnswers(edge),
        referenceTheme(edge)
    )

const dynamicKeys = (files: readonly { path: string; content: string }[]) =>
    files
        .find((file) => file.path.endsWith('/properties.d.ts'))!
        .content.split('\n')
        .find((line) => line.startsWith('export type GeneratedDynamicKeys = '))

describe.each(EDGES)('dynamic values on Tailwind %s', (edge) => {
    test('forbid: GeneratedDynamicKeys is never, and no key takes a variable ref', () => {
        const forbid = catalogueOf(edge, new Typegen({ variables: false }))
        expect(dynamicKeys(forbid.files)).toBe(
            'export type GeneratedDynamicKeys = never;'
        )
        expect(forbid.properties.members).not.toContain('TxVariableRef<')
        const allowed = catalogueOf(edge, new Typegen())
        expect(dynamicKeys(allowed.files)).toContain('"width"')
        expect(allowed.properties.members).toContain(
            'TxVariableRef<"padding", Entry>'
        )
    })

    test('forbid plans no variable probe', () => {
        const summary = summaryOf(edge)
        const theme = referenceTheme(edge)
        const forbid = new Typegen({ variables: false }).plan(summary, theme)
        const allowed = new Typegen().plan(summary, theme)
        expect(forbid.some((probe) => probe.includes('--tx-probe'))).toBe(false)
        expect(allowed.some((probe) => probe.includes('--tx-probe'))).toBe(true)
    })

    test('the mode is part of the layer id; the default id is unchanged by the option', () => {
        const summary = summaryOf(edge)
        const theme = referenceTheme(edge)
        const id = (typegen: Typegen) => typegen.catalogueId(summary, theme)
        expect(id(new Typegen({ variables: true }))).toBe(id(new Typegen()))
        expect(id(new Typegen({ variables: false }))).not.toBe(
            id(new Typegen())
        )
    })
})
