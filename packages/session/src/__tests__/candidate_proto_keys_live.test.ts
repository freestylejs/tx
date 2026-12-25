import assert from 'node:assert/strict'
import fs from 'node:fs'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import type { TxCandidateKind } from '../api/contracts.ts'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const PROTO_CANDIDATES = [
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
] as const
const UNKNOWN_BASELINE = 'not-a-utility-baseline'
const ALL_KINDS: readonly TxCandidateKind[] = [
    'validate',
    'classify',
    'order',
    'facts',
    'rules',
]

for (const edge of EDGES)
    describe(
        `prototype-key candidate queries on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('prototype-named candidates answer like an unknown class across single and combined queries without affecting p-4', async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, {
                        'tx.config.ts': `export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n`,
                        'app.css': '@import "tailwindcss";\n',
                        'app.ts': `export const classes = 'p-4 flex'\n`,
                    })
                )
                const session = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await session.start()
                    const candidates = [...PROTO_CANDIDATES, 'p-4']

                    const baseline = await session.candidates('app', {
                        kinds: ALL_KINDS,
                        candidates: [UNKNOWN_BASELINE, 'p-4'],
                    })

                    const combined = await session.candidates('app', {
                        kinds: ALL_KINDS,
                        candidates,
                    })

                    const singles = {
                        validate: (
                            await session.candidates('app', {
                                kinds: ['validate'],
                                candidates,
                            })
                        ).results.validate,
                        classify: (
                            await session.candidates('app', {
                                kinds: ['classify'],
                                candidates,
                            })
                        ).results.classify,
                        order: (
                            await session.candidates('app', {
                                kinds: ['order'],
                                candidates,
                            })
                        ).results.order,
                        facts: (
                            await session.candidates('app', {
                                kinds: ['facts'],
                                candidates,
                            })
                        ).results.facts,
                        rules: (
                            await session.candidates('app', {
                                kinds: ['rules'],
                                candidates,
                            })
                        ).results.rules,
                    }

                    for (const kind of ALL_KINDS) {
                        assert.deepEqual(
                            combined.results[kind],
                            singles[kind],
                            `${kind}: combined must match single`
                        )
                        assert.equal(combined.results[kind].length, 5)
                        for (let i = 0; i < candidates.length; i += 1) {
                            assert.equal(
                                Object.hasOwn(combined.results[kind], i),
                                true,
                                `${kind}[${i}] must be an own entry`
                            )
                        }
                        // Real class p-4 is unaffected by prototype-named siblings.
                        assert.deepEqual(
                            combined.results[kind][4],
                            baseline.results[kind][1],
                            `${kind}: p-4 must match baseline`
                        )
                    }

                    // Each prototype-named candidate matches the host’s answer for an unknown class.
                    const baseValidate = baseline.results.validate[0]!
                    const baseClassify = baseline.results.classify[0]!
                    for (let i = 0; i < PROTO_CANDIDATES.length; i += 1) {
                        const name = PROTO_CANDIDATES[i]!
                        assert.deepEqual(
                            combined.results.order[i],
                            baseline.results.order[0],
                            `order[${name}]`
                        )
                        assert.deepEqual(
                            combined.results.facts[i],
                            baseline.results.facts[0],
                            `facts[${name}]`
                        )
                        assert.deepEqual(
                            combined.results.rules[i],
                            baseline.results.rules[0],
                            `rules[${name}]`
                        )
                        assert.deepEqual(
                            combined.results.classify[i],
                            { ...baseClassify, candidate: name },
                            `classify[${name}]`
                        )
                        const val = combined.results.validate[i]!
                        assert.equal(val.valid, baseValidate.valid)
                        if (val.valid && baseValidate.valid) {
                            assert.equal(val.emits, baseValidate.emits)
                            assert.equal(val.canonical, name)
                        }
                    }
                } finally {
                    await session.dispose()
                }
            })
        }
    )
