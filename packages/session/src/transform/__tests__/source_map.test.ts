/**
 * Residual source maps (architecture §8): decode the V3 map and, for every identifier of the file outside the replaced
 * ranges, check that its position in the residual maps back to its own line and column in the file. Edits before,
 * after and on the same line; an astral character; CRLF; a copied slice; the runtime import of a plain module and of
 * an embedded `.vue` file. The residual is byte for byte what the compiler's `applyEdits` writes.
 */
import { applyEdits, type Edit } from '@tailwind-x/compiler'
import { describe, expect, test } from 'vitest'
import { residualOf } from '../residual.ts'

const BASE64 =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** The decoded segments: per generated line, `[generatedColumn, line, column]`, absolute. */
function decode(mappings: string): [number, number, number][][] {
    const lines: [number, number, number][][] = []
    let line = 0
    let column = 0
    for (const encoded of mappings.split(';')) {
        const segments: [number, number, number][] = []
        let generated = 0
        for (const segment of encoded ? encoded.split(',') : []) {
            const values: number[] = []
            let value = 0
            let shift = 0
            for (const character of segment) {
                const digit = BASE64.indexOf(character)
                value += (digit & 31) << shift
                if (digit & 32) shift += 5
                else {
                    values.push(value & 1 ? -(value >> 1) : value >> 1)
                    value = 0
                    shift = 0
                }
            }
            generated += values[0]!
            line += values[2]!
            column += values[3]!
            segments.push([generated, line, column])
        }
        lines.push(segments)
    }
    return lines
}

/** Line and column of an offset, lines broken as ECMAScript breaks them. */
function position(text: string, offset: number): [number, number] {
    const before = text.slice(0, offset).split(/\r\n|[\n\r\u2028\u2029]/u)
    return [before.length - 1, before.at(-1)!.length]
}

/** Where each identifier outside the edits lands in the residual, and where the map says it came from. */
/**
 * `inserted`: an edit the residual adds besides `edits` (an embedded file's runtime import), so the expected shift of
 * the text after it counts it.
 */
function check(
    file: string,
    text: string,
    edits: readonly Edit[],
    merge: boolean,
    inserted: readonly Edit[] = []
) {
    const { code, map } = residualOf(file, text, {
        edits,
        runtime: merge ? ['merge'] : [],
    })
    const lines = decode(map!.mappings)
    const sorted = [...edits, ...inserted].sort(
        (left, right) => left.range[0] - right.range[0]
    )
    const checked: string[] = []
    for (const match of text.matchAll(/[A-Za-z_$][\w$]*/gu)) {
        const at = match.index
        if (sorted.some((edit) => edit.range[0] <= at && at < edit.range[1]))
            continue
        const shift = sorted
            .filter((edit) => edit.range[1] <= at)
            .reduce(
                (sum, edit) =>
                    sum +
                    edit.parts.reduce(
                        (length, part) =>
                            length +
                            (typeof part === 'string'
                                ? part.length
                                : part.copy[1] - part.copy[0]),
                        0
                    ) -
                    (edit.range[1] - edit.range[0]),
                0
            )
        expect(code.slice(at + shift, at + shift + match[0].length)).toBe(
            match[0]
        )
        const [line, column] = position(code, at + shift)
        const segment = lines[line]!.filter(
            ([generated]) => generated <= column
        ).at(-1)!
        expect([segment[1], segment[2]], `${match[0]} at ${at}`).toEqual(
            position(text, at)
        )
        checked.push(match[0])
    }
    return { code, map: map!, checked }
}

const replace = (text: string, owned: string, by: string): Edit => {
    const start = text.indexOf(owned)
    return { range: [start, start + owned.length], parts: [by] }
}

describe('a residual maps every identifier back to where it was written', () => {
    test('edits before, after and on the same line; the residual is what applyEdits writes', () => {
        const text = [
            "import { tx } from '@tailwind-x/core'",
            "const s = tx.create({ a: { padding: 'p-4' } })",
            'export const A = (on: boolean) => <div className={tx.className(s.a, on && s.b)} title={label(on)} />',
            'export function label(on: boolean) { return on ? "yes" : "no" }',
        ].join('\n')
        const edits: Edit[] = [
            replace(text, "import { tx } from '@tailwind-x/core'\n", ''),
            replace(
                text,
                "tx.create({ a: { padding: 'p-4' } })",
                '{ a: { __txStyle: ["p-4"] } }'
            ),
            replace(
                text,
                'tx.className(s.a, on && s.b)',
                '__txRuntime.className(s.a, on && s.b)'
            ),
        ]
        const { code, map, checked } = check('/p/src/A.tsx', text, edits, true)
        expect(code).toBe(applyEdits(text, edits, ['merge']))
        expect(checked).toEqual(
            expect.arrayContaining(['title', 'label', 'on', 'yes'])
        )
        expect(map).toMatchObject({
            version: 3,
            file: 'A.tsx',
            sources: ['/p/src/A.tsx'],
            sourcesContent: [text],
        })
    })

    test('a copied slice maps to where it stands; an astral character and CRLF keep UTF-16 columns', () => {
        const text =
            'const face = "\u{1F600}"; const pick = tx.className(on && s.a); const after = face\r\nexport { after }\r\n'
        const testAt = text.indexOf('on && s.a')
        const edits: Edit[] = [
            {
                range: [text.indexOf('tx.className'), text.indexOf(');') + 1],
                parts: ['(', { copy: [testAt, testAt + 2] }, ' ? "a" : "")'],
            },
        ]
        const { code, map, checked } = check('/p/src/b.ts', text, edits, false)
        expect(code).toBe(applyEdits(text, edits, []))
        expect(checked).toEqual(
            expect.arrayContaining(['after', 'face', 'export'])
        )
        // The copied `on` maps to where it was written, inside the replaced call.
        const copied = code.indexOf('(on') + 1
        const segment = decode(map.mappings)[0]!
            .filter(([generated]) => generated <= copied)
            .at(-1)!
        expect([segment[1], segment[2]]).toEqual(position(text, testAt))
    })

    test('an embedded .vue file maps at file offsets, with the runtime import in its <script>', () => {
        const text = `<script setup lang="ts">
import { tx } from '@tailwind-x/core'
const name = tx.className(s.a, on && s.b); const later = name
</script>
<template><div :class="later" /></template>
`
        const edits: Edit[] = [
            replace(text, "import { tx } from '@tailwind-x/core'\n", ''),
            replace(
                text,
                'tx.className(s.a, on && s.b)',
                '__txRuntime.className(s.a, on && s.b)'
            ),
        ]
        const site = text.indexOf('</script>')
        const { code, checked } = check('/p/src/Card.vue', text, edits, true, [
            {
                range: [site, site],
                parts: [
                    '\nimport * as __txRuntime from "@tailwind-x/runtime/merge";\n',
                ],
            },
        ])
        expect(code).toContain(
            'const later = name\n\nimport * as __txRuntime from "@tailwind-x/runtime/merge";\n</script>'
        )
        expect(checked).toEqual(
            expect.arrayContaining(['later', 'template', 'div'])
        )
    })

    test('a module with no edit and no runtime is its own bytes, with no map', () => {
        expect(residualOf('/p/a.ts', 'x', { edits: [], runtime: [] })).toEqual({
            code: 'x',
            map: null,
        })
    })
})
