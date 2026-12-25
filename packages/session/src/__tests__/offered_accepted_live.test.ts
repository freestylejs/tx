/**
 * Live tier: offered = accepted on the Tailwind edges, for the stock entry and a prefixed, important one (architecture I8).
 * Every class the generated types offer compiles under its key and prints CSS; every finite class the independent oracle
 * finds in the installed Tailwind is offered under the key the compiler gives it, and under no other; every `$` alias is
 * live, and every live static variant and theme value has one. Open forms take no finite typo and no wrong key, and
 * take every class Tailwind prints with a modifier under the class's key.
 * `TX_OFFERS_PRINT=1` prints each report.
 */
import assert from 'node:assert/strict'
import { afterAll, describe, test } from 'vitest'
import { shownFindings } from './support/offers/comparison.ts'
import { EDGES, EdgeRun } from './support/offers/edge_run.ts'
import { DEFAULT_FIXTURE, PREFIX_FIXTURE } from './support/offers/fixtures.ts'

for (const edge of EDGES)
    describe(`offered = accepted on Tailwind ${edge}`, () => {
        const run = new EdgeRun(edge)
        afterAll(() => run.dispose())

        test.each([DEFAULT_FIXTURE, PREFIX_FIXTURE])(
            '$name',
            async (fixture) => {
                const report = await run.report(fixture)
                assert.ok(report.counts.offered > 5000)
                assert.ok(report.counts.oracle > 5000)
                assert.ok(report.counts.aliases > 40)
                assert.ok(report.counts.modified > 5000)
                assert.deepEqual(shownFindings(report.findings), [])
            },
            600_000
        )
    })
