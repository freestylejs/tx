// Unit tier: the child's Level 2 by state identity (architecture §6) keeps the newest `limit` derivations, a hit becomes the
// newest, and a dropped or cleared one is derived again.
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { type LevelTwoDerivation, LevelTwoMemo } from './level_two_memo.ts'

const derivation = (digest: string) =>
    ({ summary: { digest } }) as unknown as LevelTwoDerivation

describe('LevelTwoMemo', () => {
    test('keeps the newest four; a hit is the newest', () => {
        const memo = new LevelTwoMemo()
        for (const key of ['a', 'b', 'c', 'd']) memo.keep(key, derivation(key))
        assert.equal(memo.get('a')?.summary.digest, 'a')
        memo.keep('e', derivation('e'))
        assert.equal(memo.size, 4)
        assert.equal(memo.get('b'), undefined)
        for (const key of ['a', 'c', 'd', 'e'])
            assert.equal(memo.get(key)?.summary.digest, key)
    })

    test('keeping a key again replaces it; drop and clear forget', () => {
        const memo = new LevelTwoMemo(2)
        memo.keep('a', derivation('a1'))
        memo.keep('a', derivation('a2'))
        assert.equal(memo.size, 1)
        assert.equal(memo.get('a')?.summary.digest, 'a2')
        memo.keep('b', derivation('b'))
        memo.drop('a')
        assert.equal(memo.get('a'), undefined)
        memo.clear()
        assert.equal(memo.size, 0)
        assert.equal(memo.get('b'), undefined)
    })
})
