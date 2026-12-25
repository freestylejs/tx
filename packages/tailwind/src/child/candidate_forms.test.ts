/**
 * The bracketed parts `strict.disableArbitraryLiteral` reads are the union over every parse Tailwind returns. A release
 * without `printCandidate` (4.0.0) may parse an overlapping root two ways that compile differently (`bg-brand-500/[0.3]`
 * as `bg-brand` and as `bg`): the answer is invalid for the candidate query, and still carries the arbitrary modifier.
 * The design system here is a double of those parses; the live tier proves Tailwind's own.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { CandidateForms, unionKinds } from './candidate_forms.ts'
import type { TwCandidate, TwDesignSystem } from './design_system.ts'

const MODIFIER = { kind: 'arbitrary', value: '0.3' } as const

const BRAND: TwCandidate = {
    kind: 'functional',
    variants: [],
    important: false,
    root: 'bg-brand',
    value: { kind: 'named', value: '500' },
    modifier: MODIFIER,
}
const BG: TwCandidate = {
    kind: 'functional',
    variants: [],
    important: false,
    root: 'bg',
    value: { kind: 'named', value: 'brand-500' },
    modifier: MODIFIER,
}

/** A design system without `printCandidate`, whose parses of `written` compile to the nodes each one names. */
function designSystem(
    parses: Readonly<Record<string, readonly TwCandidate[]>>
): TwDesignSystem {
    return {
        theme: { prefix: null },
        parseCandidate: (raw: string) => parses[raw] ?? [],
        compileAstNodes: (candidate: TwCandidate) => [
            { node: { kind: 'rule', selector: String(candidate.root) } },
        ],
    } as unknown as TwDesignSystem
}

describe('candidate forms: the bracketed parts of every parse', () => {
    test('unionKinds: the parts of any parse, property, value, modifier', () => {
        assert.deepEqual(unionKinds([]), [])
        assert.deepEqual(unionKinds([BRAND, BG]), ['modifier'])
        assert.deepEqual(
            unionKinds([
                {
                    kind: 'arbitrary',
                    property: 'color',
                    value: 'red',
                    variants: [],
                    important: false,
                },
                {
                    kind: 'functional',
                    root: 'p',
                    value: { kind: 'arbitrary', value: '1rem' },
                    variants: [],
                    important: false,
                },
            ]),
            ['property', 'value']
        )
    })

    test('two parses that compile differently: invalid for the query, the arbitrary modifier kept', () => {
        const forms = new CandidateForms(
            designSystem({ 'bg-brand-500/[0.3]': [BRAND, BG] })
        )
        const answer = forms.answer('bg-brand-500/[0.3]')
        assert.equal(answer.valid, false)
        assert.ok(!answer.valid)
        assert.match(answer.reason, /non-equivalent parses/u)
        assert.deepEqual(answer.arbitraryKinds, ['modifier'])
    })

    test('a candidate Tailwind does not parse has no bracketed parts', () => {
        const answer = new CandidateForms(designSystem({})).answer('nope-[1]')
        assert.ok(!answer.valid)
        assert.deepEqual(answer.arbitraryKinds, [])
    })

    test('one parse: valid, its parts in the syntax', () => {
        const answer = new CandidateForms(
            designSystem({ 'bg-brand-500/[0.3]': [BRAND] })
        ).answer('bg-brand-500/[0.3]')
        assert.ok(answer.valid)
        assert.deepEqual(answer.syntax.arbitraryKinds, ['modifier'])
    })
})
