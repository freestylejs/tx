/**
 * The host's `candidateForms` reply on the wire: a valid answer carries its printed form and syntax; an invalid one its
 * reason and the bracketed parts of every parse Tailwind returned (`strict.disableArbitraryLiteral` reads them).
 */
import assert from 'node:assert/strict'
import { HOST_RESULTS, RecordDecodeError } from '@tailwind-x/model'
import { describe, test } from 'vitest'

const roundTrip = (value: unknown) =>
    HOST_RESULTS.candidateForms.parse(JSON.parse(JSON.stringify(value)), '$')

describe('candidateForms answers', () => {
    test('valid and invalid answers round-trip; an invalid one keeps its bracketed parts', () => {
        const answers = {
            'p-[1rem]': {
                valid: true as const,
                canonical: 'p-[1rem]',
                syntax: {
                    variants: [],
                    utility: 'p-[1rem]',
                    root: 'p',
                    value: '[1rem]',
                    modifier: null,
                    important: false,
                    arbitraryKinds: ['value' as const],
                },
            },
            'bg-brand-500/[0.3]': {
                valid: false as const,
                reason: 'Candidate has non-equivalent parses: bg-brand-500/[0.3]',
                arbitraryKinds: ['modifier' as const],
            },
            'nope-1': {
                valid: false as const,
                reason: 'Candidate did not parse',
                arbitraryKinds: [],
            },
        }
        assert.deepEqual(roundTrip({ answers }), { answers })
    })

    test('an invalid answer without its parts, or with an unknown part, does not decode', () => {
        assert.throws(
            () => roundTrip({ answers: { x: { valid: false, reason: 'r' } } }),
            RecordDecodeError
        )
        assert.throws(
            () =>
                roundTrip({
                    answers: {
                        x: {
                            valid: false,
                            reason: 'r',
                            arbitraryKinds: ['variant'],
                        },
                    },
                }),
            RecordDecodeError
        )
    })
})
