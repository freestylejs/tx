// Live tier: the memoized property functions of `model/src/keys` (`longhandFootprint`, `declarationCells`,
// `canonicalProperty`, `shorthandsCovering`) leave Level 1 byte-identical. Each edge's every class fact and every
// sketch (what the Level 1 record's summary keys and sketches are made of) is derived in a fresh module graph with cold
// memos, and again in another graph whose memos the other edge warmed first; the two must be the same bytes.
import { createHash } from 'node:crypto'
import type { TailwindEvidence } from '@tailwind-x/model'
import { describe, expect, test, vi } from 'vitest'
import { extractEvidence } from '../evidence/extract.ts'
import { type Edge, loadEdgeDesignSystem } from './edges.ts'

async function evidenceOf(edge: Edge): Promise<TailwindEvidence> {
    const { ds, version } = await loadEdgeDesignSystem(edge)
    return extractEvidence(
        ds,
        { version, packageDigest: 'sha256:-' },
        { digest: `sha256:memo-${edge}` }
    ).evidence
}

/** A fresh `@tailwind-x/model`: its module-scope memos start empty. */
async function freshModel(): Promise<typeof import('@tailwind-x/model')> {
    vi.resetModules()
    return import('@tailwind-x/model')
}

/** The digest of every class fact and every sketch of Level 1, derived with one model instance. */
function levelOneBytes(
    model: typeof import('@tailwind-x/model'),
    evidence: TailwindEvidence
): string {
    const knowledge = new model.LevelOneKnowledge(evidence)
    const facts = evidence.catalogue.map((entry) => [
        entry.name,
        knowledge.fact(entry.name) ?? null,
    ])
    const text = JSON.stringify({ facts, sketches: knowledge.sketches() })
    return createHash('sha256').update(text).digest('hex')
}

describe(
    'memoized key functions keep Level 1 byte-identical',
    { timeout: 240_000 },
    () => {
        test('cold memos and memos warmed by the other edge give the same facts and sketches on both edges', async () => {
            const evidence = {
                '4.0.0': await evidenceOf('4.0.0'),
                '4.3.5': await evidenceOf('4.3.5'),
            }
            // Graph A: 4.0.0 cold, then 4.3.5 warmed by 4.0.0. Graph B: the other way round.
            const a = await freshModel()
            const aOld = levelOneBytes(a, evidence['4.0.0'])
            const aNew = levelOneBytes(a, evidence['4.3.5'])
            const b = await freshModel()
            expect(b.longhandFootprint).not.toBe(a.longhandFootprint)
            const bNew = levelOneBytes(b, evidence['4.3.5'])
            const bOld = levelOneBytes(b, evidence['4.0.0'])
            expect({ '4.0.0': aOld, '4.3.5': aNew }).toEqual({
                '4.0.0': bOld,
                '4.3.5': bNew,
            })
        })
    }
)
