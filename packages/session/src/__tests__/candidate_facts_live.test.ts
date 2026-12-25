import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
    CLASS_IMPORTANT,
    CLASS_NARROWER,
    CLASS_NARROWABLE,
    CLASS_UNCERTIFIED,
} from '@tailwind-x/model'
import {
    mergeAssignments,
    type MergeAssignment,
} from '@tailwind-x/runtime/merge'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const PAIRS = [
    ['placeItems', 'place-items-center', 'alignItems', 'items-start'],
    ['placeItems', 'place-items-center', 'alignItems', 'conditional-align'],
    ['placeItems', 'place-items-center!', 'alignItems', 'items-start'],
    ['placeItems', 'place-items-center', 'alignItems', 'items-start!'],
] as const
const SOURCE = `import { tx } from '@tailwind-x/core'
${PAIRS.map(
    ([key, first, nextKey, second], index) =>
        `const a${index} = tx.style({ ${key}: '${first}' })
const b${index} = tx.style({ ${nextKey}: '${second}' })
export const p${index} = tx.props(a${index}, b${index})`
).join('\n')}
`

for (const edge of EDGES)
    describe(
        `candidate facts on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('facts reproduce compiled merges, including uncertified and important classes', async () => {
                const root = fs.realpathSync(
                    edgeProject(edge, {
                        'tx.config.ts': `export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n`,
                        'app.css':
                            '@import "tailwindcss";\n@utility conditional-align { align-items: flex-start; &:hover { align-items: center; } }\n',
                        'app.ts': SOURCE,
                    })
                )
                const session = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await session.start()
                    const snapshot = session.current()
                    const candidates = [
                        ...new Set(
                            PAIRS.flatMap(([, first, , second]) => [
                                first,
                                second,
                            ])
                        ),
                    ]
                    const answer = await session.candidates('app', {
                        kinds: ['facts'],
                        candidates: [
                            ...candidates,
                            'hover:p-[3px]',
                            'p-[3px]',
                            'p-[3px]',
                            'nope-x',
                            'bg-nope-500',
                            'group',
                        ],
                    })
                    assert.equal(answer.revision, snapshot.revision)
                    assert.equal(
                        answer.resolvedStateDigest,
                        snapshot.entries.get('app')?.resolvedStateDigest
                    )
                    assert.ok(Object.isFrozen(answer))
                    assert.ok(Object.isFrozen(answer.results))
                    assert.ok(Object.isFrozen(answer.results.facts))
                    const facts = new Map(
                        answer.results.facts.flatMap((fact) =>
                            fact === null
                                ? []
                                : [[fact.candidate, fact] as const]
                        )
                    )
                    const factOf = (candidate: string) => {
                        const fact = facts.get(candidate)
                        assert.ok(fact)
                        assert.ok(Object.isFrozen(fact))
                        assert.ok(Object.isFrozen(fact.cells))
                        return fact
                    }
                    assert.ok(
                        factOf('place-items-center').flags & CLASS_NARROWABLE
                    )
                    assert.ok(factOf('items-start').flags & CLASS_NARROWER)
                    assert.ok(
                        factOf('conditional-align').flags & CLASS_UNCERTIFIED
                    )
                    assert.ok(factOf('items-start!').flags & CLASS_IMPORTANT)
                    assert.equal(factOf('hover:p-[3px]').key, 'padding')
                    assert.ok(
                        factOf('hover:p-[3px]').cells.every((cell) =>
                            cell.startsWith('["hover"]\u001f')
                        )
                    )
                    assert.notDeepEqual(
                        factOf('hover:p-[3px]').cells,
                        factOf('p-[3px]').cells
                    )
                    assert.deepEqual(answer.results.facts.slice(-3), [
                        null,
                        null,
                        null,
                    ])
                    assert.deepEqual(
                        answer.results.facts.at(-4),
                        answer.results.facts.at(-5)
                    )
                    const residual = session.transform({
                        file: path.join(root, 'app.ts'),
                        source: SOURCE,
                        sourceMap: false,
                    })
                    assert.ok(residual)
                    const compiled = [
                        ...residual.code.matchAll(/"className":"([^"]*)"/gu),
                    ].map((match) => match[1])
                    const merged = PAIRS.map(
                        ([key, first, nextKey, second]) => {
                            const assignments: MergeAssignment[] = [
                                [key, first],
                                [nextKey, second],
                            ].map(([expectedKey, candidate]) => {
                                assert.ok(candidate)
                                const fact = factOf(candidate)
                                assert.equal(fact.key, expectedKey)
                                return [
                                    fact.key,
                                    [[fact.candidate, fact.cells, fact.flags]],
                                ]
                            })
                            return mergeAssignments(assignments)
                                .flatMap(([, classes]) =>
                                    classes.map(([name]) => name)
                                )
                                .join(' ')
                        }
                    )
                    assert.deepEqual(merged, compiled)
                    for (const candidate of candidates) {
                        const single = await session.candidates('app', {
                            kinds: ['facts'],
                            candidates: [candidate],
                        })
                        assert.deepEqual(single.results.facts, [
                            factOf(candidate),
                        ])
                    }
                    assert.equal(session.current(), snapshot)
                    fs.appendFileSync(
                        path.join(root, 'app.css'),
                        '\n@utility added { color: red; }\n'
                    )
                    await assert.rejects(
                        session.candidates('app', {
                            kinds: ['facts'],
                            candidates: ['p-4'],
                        }),
                        /TX0001/u
                    )
                } finally {
                    await session.dispose()
                }
            })
        }
    )
