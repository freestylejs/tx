// Live tier: facts from the AST evidence equal facts from Tailwind's own printed CSS (candidatesToCss)
// for every catalogue class, on every edge. Facts: per target, properties in order, helper writes and reads, at-rule
// conditions, important flags, and the @property registrations; the declaration lists (values included) too.
import { describe, expect, test } from 'vitest'
import { extractEvidence } from '../evidence/extract.ts'
import {
    cssClassFacts,
    declarationList,
    entryFacts,
} from '../evidence/facts.ts'
import { EDGES, loadEdgeDesignSystem } from './edges.ts'

describe('AST facts equal CSS facts over the whole catalogue', () => {
    test.each(EDGES)(
        'tailwindcss %s',
        async (edge) => {
            const { ds, version } = await loadEdgeDesignSystem(edge)
            const { evidence } = extractEvidence(ds, {
                version,
                packageDigest: 'sha256:-',
            })
            const css = ds.candidatesToCss(
                evidence.catalogue.map((entry) => entry.name)
            )
            const factMismatches: string[] = []
            const declarationMismatches: string[] = []
            const silent: string[] = []
            evidence.catalogue.forEach((entry, index) => {
                const text = css[index]
                if (typeof text !== 'string' || text.length === 0) {
                    silent.push(entry.name)
                    if (entry.entries.length > 0)
                        factMismatches.push(entry.name)
                    return
                }
                const fromCss = cssClassFacts(entry.name, text)
                if (
                    JSON.stringify(
                        entryFacts(entry.entries, entry.properties)
                    ) !== JSON.stringify(fromCss.facts)
                )
                    factMismatches.push(entry.name)
                if (
                    JSON.stringify(declarationList(entry.entries)) !==
                    JSON.stringify(declarationList(fromCss.entries))
                )
                    declarationMismatches.push(entry.name)
                expect(fromCss.extraRoots).toEqual([])
            })
            expect(evidence.catalogue.length).toBeGreaterThan(11_000)
            expect(factMismatches).toEqual([])
            expect(declarationMismatches).toEqual([])
            // A name that compiles to nothing is no class (4.0.0 lists `inset-shadow`).
            expect(silent).toEqual([])
        },
        60_000
    )
})
