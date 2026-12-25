import assert from 'node:assert/strict'
import fs from 'node:fs'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const APP_CSS = `@import "tailwindcss";
@utility fade {
  /* fade */
  transition:
    opacity 150ms,
    transform 150ms;
}
.card .p-4,
.other {
  color: red;
}
`

const APP_TS = `export const classes = 'flex p-4 card animate-spin'\n`

for (const edge of EDGES)
    describe(
        `combined candidate queries on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('combined kinds match single-kind calls for used, unused, non-emitting and invalid candidates', async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, {
                        'tx.config.ts': `export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n`,
                        'app.css': APP_CSS,
                        'app.ts': APP_TS,
                    })
                )
                const session = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await session.start()
                    const snapshot = session.current()
                    const digest =
                        snapshot.entries.get('app')?.resolvedStateDigest

                    const candidates = [
                        'p-4', // used emitting + authored shared selector
                        'animate-spin', // used with keyframes
                        'md:fade', // unused Prettier-formatted @utility
                        'hover:bg-red-500/50', // unused with variant + modifier
                        'group', // non-emitting marker
                        'not-a-utility', // non-emitting valid-form unknown
                        'bad::[unclosed', // invalid syntax
                    ]

                    const [vSingle, cSingle, oSingle, fSingle, rSingle] =
                        await Promise.all([
                            session.candidates('app', {
                                kinds: ['validate'],
                                candidates,
                            }),
                            session.candidates('app', {
                                kinds: ['classify'],
                                candidates,
                            }),
                            session.candidates('app', {
                                kinds: ['order'],
                                candidates,
                            }),
                            session.candidates('app', {
                                kinds: ['facts'],
                                candidates,
                            }),
                            session.candidates('app', {
                                kinds: ['rules'],
                                candidates,
                            }),
                        ])

                    const allKinds = await session.candidates('app', {
                        kinds: [
                            'validate',
                            'classify',
                            'order',
                            'facts',
                            'rules',
                        ],
                        candidates,
                    })
                    assert.equal(allKinds.revision, snapshot.revision)
                    assert.equal(allKinds.resolvedStateDigest, digest)
                    assert.ok(Object.isFrozen(allKinds))
                    assert.ok(Object.isFrozen(allKinds.results))
                    assert.ok(Object.isFrozen(allKinds.results.validate))
                    assert.ok(Object.isFrozen(allKinds.results.classify))
                    assert.ok(Object.isFrozen(allKinds.results.order))
                    assert.ok(Object.isFrozen(allKinds.results.facts))
                    assert.ok(Object.isFrozen(allKinds.results.rules))
                    assert.deepEqual(
                        allKinds.results.validate,
                        vSingle.results.validate
                    )
                    assert.deepEqual(
                        allKinds.results.classify,
                        cSingle.results.classify
                    )
                    assert.deepEqual(
                        allKinds.results.order,
                        oSingle.results.order
                    )
                    assert.deepEqual(
                        allKinds.results.facts,
                        fSingle.results.facts
                    )
                    assert.deepEqual(
                        allKinds.results.rules,
                        rSingle.results.rules
                    )

                    // Per-candidate single-item combined calls
                    for (const candidate of candidates) {
                        const [sv, sf, sr] = await Promise.all([
                            session.candidates('app', {
                                kinds: ['validate'],
                                candidates: [candidate],
                            }),
                            session.candidates('app', {
                                kinds: ['facts'],
                                candidates: [candidate],
                            }),
                            session.candidates('app', {
                                kinds: ['rules'],
                                candidates: [candidate],
                            }),
                        ])
                        const combined = await session.candidates('app', {
                            kinds: ['validate', 'facts', 'rules'],
                            candidates: [candidate],
                        })
                        assert.deepEqual(Object.keys(combined.results).sort(), [
                            'facts',
                            'rules',
                            'validate',
                        ])
                        assert.deepEqual(
                            combined.results.validate,
                            sv.results.validate
                        )
                        assert.deepEqual(
                            combined.results.facts,
                            sf.results.facts
                        )
                        assert.deepEqual(
                            combined.results.rules,
                            sr.results.rules
                        )
                    }

                    // Mixed subset without answers (rules + order) and duplicate kinds
                    const rulesOrder = await session.candidates('app', {
                        kinds: ['rules', 'order', 'rules'],
                        candidates: ['md:fade', 'group'],
                    })
                    assert.deepEqual(Object.keys(rulesOrder.results).sort(), [
                        'order',
                        'rules',
                    ])
                    const [roR, roO] = await Promise.all([
                        session.candidates('app', {
                            kinds: ['rules'],
                            candidates: ['md:fade', 'group'],
                        }),
                        session.candidates('app', {
                            kinds: ['order'],
                            candidates: ['md:fade', 'group'],
                        }),
                    ])
                    assert.deepEqual(
                        rulesOrder.results.rules,
                        roR.results.rules
                    )
                    assert.deepEqual(
                        rulesOrder.results.order,
                        roO.results.order
                    )
                    assert.equal(rulesOrder.results.rules[1], null)

                    // History independence: earlier combined call does not leak into later call
                    const again = await session.candidates('app', {
                        kinds: ['validate', 'facts', 'rules'],
                        candidates: ['md:fade'],
                    })
                    const freshR = await session.candidates('app', {
                        kinds: ['rules'],
                        candidates: ['md:fade'],
                    })
                    assert.deepEqual(again.results.rules, freshR.results.rules)
                } finally {
                    await session.dispose()
                }
            })

            test('rejects empty kinds, unknown kinds and mixed kind/kinds synchronously with TX0001', async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, {
                        'tx.config.ts': `export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n`,
                        'app.css': '@import "tailwindcss";\n',
                        'app.ts': 'export const classes = "p-4"\n',
                    })
                )
                const session = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await session.start()
                    const badQueries: unknown[] = [
                        { kinds: [], candidates: ['p-4'] },
                        { kinds: ['validate', 'bogus'], candidates: ['p-4'] },
                        { kinds: ['nope'], candidates: ['p-4'] },
                        { kind: 'validate', candidates: ['p-4'] },
                        {
                            kind: 'validate',
                            kinds: ['validate'],
                            candidates: ['p-4'],
                        },
                        { kinds: 'validate', candidates: ['p-4'] },
                        { kinds: [123], candidates: ['p-4'] },
                    ]
                    for (const invalid of badQueries)
                        assert.throws(
                            () => session.candidates('app', invalid as never),
                            /TX0001/u
                        )
                } finally {
                    await session.dispose()
                }
            })
        }
    )
