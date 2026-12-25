/**
 * `tx.condition()` takes one variant segment without whitespace (TX1102 for empty/compound, TX1107 for whitespace),
 * read as Tailwind's `segment()` reads it: a colon inside a quoted run or brackets is no separator.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { analyzeModule } from '../index.ts'

const diagnose = (segment: string) =>
    analyzeModule(
        `import { tx } from '@tailwind-x/core'\nexport const c = tx.condition(${JSON.stringify(segment)})\n`,
        { fileName: 'a.ts' }
    ).diagnostics

const codes = (segment: string) =>
    diagnose(segment).map((diagnostic) => diagnostic.code)

describe('tx.condition() segments', () => {
    test('one segment, with a colon or a closer inside brackets or quotes, is accepted', () => {
        for (const segment of [
            'hover',
            '[&:hover]',
            '[&_.prop-token::after]',
            "[&[data-x=']']:hover]",
            "data-[label=':']",
            "data-[label='[']",
        ])
            assert.deepEqual(codes(segment), [], segment)
    })

    test('several segments are TX1102', () => {
        for (const segment of ['md:hover', "data-[label='[']:hover"])
            assert.deepEqual(codes(segment), ['TX1102'], segment)
    })

    test('whitespace in a condition segment is TX1107 with a _ suggestion', () => {
        const [first] = diagnose('[& .prop-token::after]')
        assert.equal(first?.code, 'TX1107')
        assert.match(first?.message ?? '', /\[& \.prop-token::after\]/u)
        assert.match(first?.message ?? '', /\[&_\.prop-token::after\]/u)
        assert.match(
            first?.suggestedResolution ?? '',
            /\[&_\.prop-token::after\]/u
        )

        for (const segment of [
            '[& .a .b]',
            '[&\t.a]',
            '[&\n.a]',
            ' hover ',
            '   ',
        ])
            assert.deepEqual(codes(segment), ['TX1107'], segment)
    })
})
