/**
 * The resolver child's spawn time (spawn to ready, oxc-resolver loaded) and batch round trips.
 * Reported with the machine load, never asserted.
 */
import path from 'node:path'
import { expect, test } from 'vitest'
import { ChildResolverClient, type ResolveRequest } from '../index.ts'
import { matrixCases } from './support/matrix_cases.ts'
import { workspace } from './support/workspace.ts'

const median = (values: number[]) =>
    values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!

async function timed(run: () => Promise<unknown>): Promise<number> {
    const started = performance.now()
    await run()
    return performance.now() - started
}

test('resolver child: spawn to ready, one-request and matrix-batch round trips', async () => {
    const spawns: number[] = []
    for (let round = 0; round < 7; round += 1) {
        const client = new ChildResolverClient()
        spawns.push(await timed(() => client.start()))
        client.close()
    }
    const requests: ResolveRequest[] = matrixCases().map((matrixCase) => {
        const root = workspace({
            [matrixCase.importer]: '',
            ...matrixCase.files,
        })
        return {
            kind: 'source',
            specifier: matrixCase.specifier,
            from: path.join(root, matrixCase.importer),
        }
    })
    const client = new ChildResolverClient()
    await client.start()
    const single: number[] = []
    const batch: number[] = []
    for (let round = 0; round < 21; round += 1) {
        single.push(await timed(() => client.resolve([requests[0]!])))
        batch.push(await timed(() => client.resolve(requests)))
    }
    client.close()
    const round2 = (value: number) => Math.round(value * 100) / 100
    process.stdout.write(
        `c cost ${JSON.stringify({
            spawnToReadyMs: {
                median: round2(median(spawns)),
                all: spawns.map(round2),
            },
            singleRequestRoundTripMs: round2(median(single)),
            batch: {
                requests: requests.length,
                roundTripMs: round2(median(batch)),
            },
        })}\n`
    )
    expect(requests.length).toBeGreaterThan(50)
}, 120_000)
