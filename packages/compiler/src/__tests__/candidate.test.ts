import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { writtenCandidate } from '../index.ts'

describe('writtenCandidate: a literal at a variant path, in the form Tailwind parses', () => {
    test('variant segments come first, then the literal as written', () => {
        assert.equal(writtenCandidate([], 'p-4', null), 'p-4')
        assert.equal(
            writtenCandidate(['md', 'hover'], 'p-4', null),
            'md:hover:p-4'
        )
        assert.equal(
            writtenCandidate(['md'], 'focus:p-4', null),
            'md:focus:p-4'
        )
    })

    test('a theme prefix stays first: `tw:md:p-4`, never `md:tw:p-4`', () => {
        assert.equal(writtenCandidate([], 'tw:p-4', 'tw'), 'tw:p-4')
        assert.equal(writtenCandidate(['md'], 'tw:p-4', 'tw'), 'tw:md:p-4')
        assert.equal(
            writtenCandidate(['md', 'hover'], 'tw:focus:p-4', 'tw'),
            'tw:md:hover:focus:p-4'
        )
    })

    test('a literal without the prefix is composed as written (its facts say it lacks the prefix)', () => {
        assert.equal(writtenCandidate(['md'], 'p-4', 'tw'), 'md:p-4')
        assert.equal(writtenCandidate(['md'], 'twx:p-4', 'tw'), 'md:twx:p-4')
    })
})
