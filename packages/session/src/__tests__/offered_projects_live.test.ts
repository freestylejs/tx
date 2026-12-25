/**
 * Live tier: offered = accepted on the Tailwind edges, for entries that change what Tailwind has (architecture I8): theme
 * resets, an inline redefinition under a prefix, new theme names, an overlapping `@utility`, a plugin by `@plugin` and by
 * `@config`, a custom variant, tokens. The rules are `offered_accepted_live.test.ts`'s.
 */
import assert from 'node:assert/strict'
import { afterAll, describe, test } from 'vitest'
import { shownFindings } from './support/offers/comparison.ts'
import { EDGES, EdgeRun } from './support/offers/edge_run.ts'
import { PROJECT_FIXTURES } from './support/offers/fixtures.ts'

for (const edge of EDGES)
    describe(`offered = accepted in a project on Tailwind ${edge}`, () => {
        const run = new EdgeRun(edge)
        afterAll(() => run.dispose())

        test.each(PROJECT_FIXTURES)(
            '$name',
            async (fixture) => {
                const report = await run.report(fixture)
                assert.ok(report.counts.offered > 500)
                assert.ok(report.counts.oracle > 500)
                assert.ok(report.counts.aliases > 40)
                assert.deepEqual(shownFindings(report.findings), [])
            },
            600_000
        )
    })
