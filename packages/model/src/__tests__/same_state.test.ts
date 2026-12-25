/** A state loaded again for a revision's work: whether it has the revision's knowledge, and is the revision's state. */
import { describe, expect, test } from 'vitest'
import {
    type CatalogueSummary,
    sameKnowledge,
    sameState,
} from '../host/summary.ts'
import type { StateRead } from '../knowledge/evidence.ts'

const PLUGIN: StateRead = ['module', 'sha256:plugin']
const LAZY: StateRead = ['file', 'sha256:property']
const SAVED: StateRead = ['file', 'sha256:property-saved']

function summary(
    digest: string,
    base: string | null,
    reads: readonly StateRead[]
): CatalogueSummary {
    return {
        tailwind: { version: '4.3.5', packageDigest: 'sha256:tailwind' },
        digest,
        ...(base === null ? {} : { base }),
        reads,
        prefix: null,
        classes: [],
        modifierLists: [],
        admissionSignatures: [],
        propertyLists: [],
        examples: [],
        variants: [],
        namespaces: [],
        variantTargets: [],
    }
}

const REVISION = summary('sha256:with-lazy', 'sha256:base', [PLUGIN, LAZY])

describe('a state loaded again', () => {
    test('a fresh process that has not made a read the revision’s process carried is the same state', () => {
        const fresh = summary('sha256:fresh', 'sha256:base', [PLUGIN])
        expect(sameState(REVISION, fresh)).toBe(true)
        expect(sameState(fresh, REVISION)).toBe(true)
    })

    test('a file read with other bytes is another state, with the same knowledge', () => {
        const saved = summary('sha256:saved', 'sha256:base', [PLUGIN, SAVED])
        expect(sameState(REVISION, saved)).toBe(false)
        expect(sameKnowledge(REVISION, saved)).toBe(true)
    })

    test('other knowledge is neither', () => {
        const other = summary('sha256:other', 'sha256:other-base', [
            PLUGIN,
            LAZY,
        ])
        expect(sameKnowledge(REVISION, other)).toBe(false)
        expect(sameState(REVISION, other)).toBe(false)
    })

    test('a summary without a base is its digest alone', () => {
        const bare = summary('sha256:with-lazy', null, [PLUGIN, LAZY])
        expect(sameKnowledge(bare, { ...REVISION, digest: 'sha256:x' })).toBe(
            false
        )
        expect(sameState(bare, bare)).toBe(true)
    })
})
