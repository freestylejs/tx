/**
 * Live tier: one state, one answer (architecture I1), on the Tailwind edges. Over a sequence of stylesheet edits and their
 * undo, the generated types and the class facts are the same from an edited session, a cold store, a warm store, a
 * fresh project on another project's warm store, and no store at all; and the candidate answers are what the installed
 * Tailwind itself prints for that stylesheet.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
    type Edge,
    edgePackage,
    edgeProject,
    InstalledTailwind,
    UniverseOracle,
} from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'
import { STORE_DIRECTORY } from '../store/knowledge_store.ts'
import { EDGES } from './support/offers/edge_run.ts'
import { fixtureFiles } from './support/offers/fixtures.ts'
import {
    answerFindings,
    differences,
    factsOf,
    mapDifferences,
    sessionFacts,
    type StateFacts,
} from './support/offers/state_facts.ts'

interface State {
    readonly name: string
    readonly css: string
}

interface Sequence {
    readonly name: string
    /** The first state is also the last: the undo. */
    readonly states: readonly State[]
    readonly witnesses: readonly string[]
}

const STOCK = '@import "tailwindcss";\n'
const PREFIXED = '@import "tailwindcss" prefix(tw);\n'

const WITNESSES = [
    'rounded',
    'rounded-md',
    'rounded-tl',
    'rounded-wide',
    'max-w-screen-n',
    'max-w-screen-sm',
    'p-px',
    'items-center',
    'order-none',
    'truncate',
    'text-center',
]

const SEQUENCES: readonly Sequence[] = [
    {
        name: 'stock',
        witnesses: WITNESSES,
        states: [
            { name: 'stock', css: STOCK },
            {
                name: 'a custom variant only',
                css: `${STOCK}@custom-variant probe-first (&[data-probe="first"]);\n`,
            },
            {
                name: 'another custom variant only',
                css: `${STOCK}@custom-variant probe-second (&[data-probe="second"]);\n`,
            },
            {
                name: 'radius reset',
                css: `${STOCK}@theme { --radius-*: initial; }\n`,
            },
            {
                name: 'new theme names',
                css: `${STOCK}@theme { --breakpoint-n: 61rem; --inset-shadow: 0 1px 3px black; }\n`,
            },
            {
                name: 'overlapping @utility',
                css: `${STOCK}@theme { --notch-md: 8px; --notch-wide: 12px; }\n@utility rounded-* { margin: --value(--notch-*); }\n`,
            },
        ],
    },
    {
        name: 'prefixed',
        witnesses: WITNESSES.map((name) => `tw:${name}`),
        states: [
            { name: 'prefixed', css: PREFIXED },
            {
                name: 'inline radius',
                css: `${PREFIXED}@theme inline { --radius-md: 9px; }\n`,
            },
            {
                name: 'radius value',
                css: `${PREFIXED}@theme { --radius: 9px; }\n`,
            },
        ],
    },
]

const STYLES = 'src/styles.css'

const projectOn = (edge: Edge, css: string) =>
    edgeProject(edge, {
        ...fixtureFiles({ css, files: {} }),
        'src/empty.ts': 'export {}\n',
    })

/** A project in `css` whose store is a copy of `from`'s. */
function projectWithStore(edge: Edge, css: string, from: string): string {
    const root = projectOn(edge, css)
    fs.cpSync(
        path.join(from, STORE_DIRECTORY),
        path.join(root, STORE_DIRECTORY),
        { recursive: true }
    )
    return root
}

/** Each state's facts from one session that edits its stylesheet through all of them and back. */
async function editedFacts(
    edge: Edge,
    sequence: Sequence
): Promise<StateFacts[]> {
    const [first, ...rest] = sequence.states
    assert.ok(first !== undefined)
    const root = projectOn(edge, first.css)
    const session = await Session.start({ root, css: 'served' })
    const facts: StateFacts[] = []
    try {
        facts.push(
            await factsOf(session, await session.apply([]), sequence.witnesses)
        )
        const file = path.join(root, STYLES)
        for (const state of [...rest, first]) {
            fs.writeFileSync(file, state.css)
            facts.push(
                await factsOf(
                    session,
                    await session.apply([{ file, kind: 'change' }]),
                    sequence.witnesses
                )
            )
        }
        return facts
    } finally {
        await session.dispose()
    }
}

for (const edge of EDGES)
    describe(`state identity on Tailwind ${edge}`, () => {
        const oracle = new UniverseOracle(
            new InstalledTailwind(edgePackage(edge, 'tailwindcss'))
        )

        test.each(SEQUENCES)(
            '$name entry: every store and every edit gives the same types and facts',
            async (sequence) => {
                const { states, witnesses } = sequence
                const found: string[] = []
                const note = (where: string, list: readonly string[]) => {
                    for (const item of list) found.push(`${where}: ${item}`)
                }
                const scratch: StateFacts[] = []
                for (const { css } of states)
                    scratch.push(
                        await sessionFacts(
                            projectOn(edge, css),
                            'bypass',
                            witnesses
                        )
                    )
                const [first] = states
                assert.ok(first !== undefined)

                const cold = projectOn(edge, first.css)
                const same = (
                    where: string,
                    at: number,
                    facts: StateFacts | undefined
                ) => {
                    const expected = scratch[at]
                    assert.ok(expected !== undefined && facts !== undefined)
                    note(where, differences(expected, facts))
                }
                const started = async (
                    where: string,
                    at: number,
                    root: string
                ) => {
                    const facts = await sessionFacts(
                        root,
                        'read-write',
                        witnesses
                    )
                    note(
                        `${where}, prepared`,
                        mapDifferences(
                            'types',
                            scratch[at]?.types ?? new Map(),
                            facts.prepared
                        )
                    )
                    same(`${where}, built`, at, facts)
                }
                for (const where of ['cold store', 'warm store'])
                    await started(where, 0, cold)

                for (const [at, state] of states.entries()) {
                    const expected = scratch[at]
                    assert.ok(expected !== undefined)
                    if (at > 0)
                        await started(
                            `${state.name}: another project's store`,
                            at,
                            projectWithStore(edge, state.css, cold)
                        )
                    note(
                        `${state.name}: Tailwind itself`,
                        answerFindings(
                            expected.answers,
                            await oracle.css(
                                {
                                    base: oracle.install.directory,
                                    css: state.css,
                                },
                                witnesses
                            )
                        )
                    )
                }

                const edited = await editedFacts(edge, sequence)
                for (const [at, facts] of edited.entries()) {
                    const undone = at === states.length
                    const state = states[undone ? 0 : at]
                    same(
                        `${state?.name}: ${undone ? 'undone' : 'edited'}`,
                        undone ? 0 : at,
                        facts
                    )
                }
                assert.deepEqual(found, [])
            },
            900_000
        )
    })
