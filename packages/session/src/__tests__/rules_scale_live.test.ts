import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

// The cost of `rules` does not grow with the query sheet (session reference F): whole-catalogue rules on the built public session, both edges and both routes. A batch costs about the same
// however many candidates the state has already been asked or committed, and a whole-catalogue request stays well
// inside the host deadline (10 s).
const EDGES = ['4.0.0', '4.3.5'] as const
const HOST_DEADLINE_MS = 10_000

async function open(edge: Edge) {
    const root = edgeProject(edge, {
        'tx.config.ts':
            "export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n",
        'app.css': '@import "tailwindcss";\n',
        'app.ts': 'export const classes = "p-4"\n',
    })
    const session = createDevelopmentBuildSession({
        rootDirectory: root,
        config: { kind: 'file', file: 'tx.config.ts' },
    })
    await session.start()
    return session
}

type Session = Awaited<ReturnType<typeof open>>

/** One `rules` request: its time and its answers. */
async function timed(session: Session, candidates: readonly string[]) {
    const start = performance.now()
    const answer = await session.candidates('app', {
        kinds: ['rules'],
        candidates,
    })
    const ms = performance.now() - start
    assert.equal(answer.results.rules.length, candidates.length)
    return { ms, results: answer.results.rules }
}

/** Fifty batches of twenty, in catalogue order; each batch's time. */
async function batches(
    session: Session,
    names: readonly string[]
): Promise<readonly number[]> {
    const times: number[] = []
    for (let at = 0; at < 1000; at += 20)
        times.push((await timed(session, names.slice(at, at + 20))).ms)
    return times
}

function mean(values: readonly number[]): number {
    return values.reduce((sum, value) => sum + value, 0) / values.length
}

/** The last ten batches cost about what the first ten did (a growing sheet once made them 65 times dearer). */
function assertFlat(times: readonly number[], label: string): void {
    const first = mean(times.slice(0, 10))
    const last = mean(times.slice(-10))
    assert.ok(
        last <= 4 * first + 50,
        `${label}: the last ten batches took ${last.toFixed(1)} ms on average, the first ten ${first.toFixed(1)} ms`
    )
}

describe.each(EDGES)('whole-catalogue rules on Tailwind %s', (edge) => {
    test(
        'batch cost stays flat as the asked candidates and the committed sheet grow',
        { timeout: 300_000 },
        async () => {
            const session = await open(edge)
            try {
                const names = (await session.catalogue('app')).classes
                assert.ok(names.length > 10_000)

                const unusedBatches = await batches(session, names)
                assertFlat(unusedBatches, 'unused')
                const unusedRest = await timed(session, names.slice(1000))

                await session.apply({
                    changes: [
                        {
                            kind: 'update',
                            file: 'app.ts',
                            source: `export const classes = ${JSON.stringify(names.join(' '))}\n`,
                        },
                    ],
                })
                const usedBatches = await batches(session, names)
                assertFlat(usedBatches, 'used')
                const usedAll = await timed(session, names)

                for (const ms of [unusedRest.ms, usedAll.ms])
                    assert.ok(ms < HOST_DEADLINE_MS, `${ms.toFixed(0)} ms`)
                const emitting = (results: readonly unknown[]) =>
                    results.filter((result) => result !== null).length
                assert.equal(
                    emitting(usedAll.results.slice(1000)),
                    emitting(unusedRest.results)
                )
                process.stdout.write(
                    `rules-scale ${JSON.stringify({
                        edge,
                        classes: names.length,
                        unusedBatches: unusedBatches.map(Math.round),
                        unusedRestMs: Math.round(unusedRest.ms),
                        usedBatches: usedBatches.map(Math.round),
                        usedAllMs: Math.round(usedAll.ms),
                    })}\n`
                )
            } finally {
                await session.dispose()
            }
        }
    )
})
