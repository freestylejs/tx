/** A fixture's run on a Tailwind whose classes nobody can list fails, and says where (live tier, both edges). */
import fs from 'node:fs'
import {
    edgePackage,
    edgeProject,
    forkedTailwind,
    InstalledTailwind,
    linkPackage,
    UniverseOracle,
} from '@tailwind-x/testkit'
import { describe, expect, test } from 'vitest'
import { EDGES } from './support/offers/edge_run.ts'
import { DEFAULT_FIXTURE, fixtureFiles } from './support/offers/fixtures.ts'
import { runFixture } from './support/offers/harness.ts'

describe.each(EDGES)(
    'offered = accepted on forks of Tailwind %s',
    { timeout: 300_000 },
    (edge) => {
        test('a root that takes a value apart is a finding', async () => {
            const fork = forkedTailwind(edgePackage(edge, 'tailwindcss'), {
                table: 'var FRESH={glass:{smoked:1,clear:1},copper:{patina:1}};',
                takes: '((parts)=>FRESH[parts[0]]?.[parts[1]]===1)(value.split("-"))',
            })
            const root = fs.realpathSync(
                edgeProject(edge, fixtureFiles(DEFAULT_FIXTURE))
            )
            linkPackage(root, 'tailwindcss', fork)
            const { findings } = await runFixture({
                oracle: new UniverseOracle(new InstalledTailwind(fork)),
                fixture: DEFAULT_FIXTURE,
                root,
                scope: { kind: 'roots', roots: ['filter'] },
            })
            expect(
                findings.filter(({ rule }) => rule === 'unlisted-values')
            ).toEqual([
                {
                    rule: 'unlisted-values',
                    spelling: 'filter',
                    key: null,
                    source: 'value.split("-")',
                },
            ])
        })
    }
)
