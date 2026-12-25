import assert from 'node:assert/strict'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

// Session reference F: each unused query is answered from a sheet of that
// call alone, which prints the current revision's committed input with the call's candidates. A candidate committed
// later reaches a shared node; one removed later leaves it at once. A candidate that prints its own nodes is never
// affected. `alpha:block` and `beta:flex` print one selector.
const OVERLAPPING = [
    '@tailwind utilities;',
    '@custom-variant alpha (&.beta\\:flex);',
    '@custom-variant beta (.alpha\\:block&);',
].join('\n')

const source = (classes: string): string =>
    'export const classes = ' + JSON.stringify(classes) + '\n'

async function open(edge: Edge, classes: string) {
    const root = edgeProject(edge, {
        'tx.config.ts':
            "export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n",
        'app.css': OVERLAPPING,
        'app.ts': source(classes),
    })
    const session = createDevelopmentBuildSession({
        rootDirectory: root,
        config: { kind: 'file', file: 'tx.config.ts' },
    })
    await session.start()
    return session
}

type Session = Awaited<ReturnType<typeof open>>

async function query(session: Session, candidates: readonly string[]) {
    const revision = session.current().revision
    const css = session.css('app')
    const answer = await session.candidates('app', {
        kinds: ['rules'],
        candidates,
    })
    assert.equal(answer.revision, revision)
    assert.equal(session.css('app'), css)
    return new Map(
        candidates.map((candidate, index) => [
            candidate,
            answer.results.rules[index]?.css ?? null,
        ])
    )
}

async function commit(session: Session, classes: string): Promise<void> {
    const before = session.current()
    await session.apply({
        changes: [{ kind: 'update', file: 'app.ts', source: source(classes) }],
    })
    const after = session.current()
    assert.notEqual(after.revision, before.revision)
    assert.equal(
        after.entries.get('app')?.resolvedStateDigest,
        before.entries.get('app')?.resolvedStateDigest
    )
}

describe.each(['4.0.0', '4.3.5'] as const)(
    'the query sheet follows the current committed input on Tailwind %s',
    (edge) => {
        // architecture §7: a cold session start derives the entry’s committed knowledge before candidate queries.
        test(
            'a candidate committed later reaches the shared node, after earlier queries and in a fresh session',
            { timeout: 180_000 },
            async () => {
                const warm = await open(edge, 'underline')
                const fresh = await open(edge, 'underline')
                try {
                    const first = await query(warm, ['alpha:block'])
                    assert.match(
                        first.get('alpha:block') ?? '',
                        /display:\s*block/u
                    )
                    assert.doesNotMatch(
                        first.get('alpha:block') ?? '',
                        /display:\s*flex/u
                    )

                    await commit(warm, 'underline beta:flex')
                    await commit(fresh, 'underline beta:flex')
                    assert.match(warm.css('app'), /display:\s*flex/u)

                    // Warm: alpha:block was asked before beta:flex was committed. Alone, then with another
                    // unused candidate.
                    for (const asked of [
                        ['alpha:block'],
                        ['italic', 'alpha:block'],
                    ]) {
                        const answer = await query(warm, asked)
                        const css = answer.get('alpha:block') ?? ''
                        assert.match(css, /display:\s*block/u)
                        assert.match(css, /display:\s*flex/u)
                    }
                    // Fresh: the first query of the state prints the committed beta:flex too.
                    const created = await query(fresh, ['alpha:block'])
                    assert.match(
                        created.get('alpha:block') ?? '',
                        /display:\s*block/u
                    )
                    assert.match(
                        created.get('alpha:block') ?? '',
                        /display:\s*flex/u
                    )
                } finally {
                    await Promise.all([warm.dispose(), fresh.dispose()])
                }
            }
        )

        test(
            'a candidate removed later leaves the shared node at once',
            { timeout: 180_000 },
            async () => {
                const session = await open(edge, 'underline beta:flex')
                try {
                    const before = await query(session, ['alpha:block'])
                    assert.match(
                        before.get('alpha:block') ?? '',
                        /display:\s*flex/u
                    )
                    await commit(session, 'underline')
                    assert.doesNotMatch(session.css('app'), /display:\s*flex/u)
                    const after = await query(session, ['alpha:block'])
                    // beta:flex, committed earlier in the state, has left the shared node.
                    assert.match(
                        after.get('alpha:block') ?? '',
                        /display:\s*block/u
                    )
                    assert.doesNotMatch(
                        after.get('alpha:block') ?? '',
                        /display:\s*flex/u
                    )
                } finally {
                    await session.dispose()
                }
            }
        )

        test(
            'a candidate that prints its own nodes stays byte-identical to its committed slice',
            { timeout: 180_000 },
            async () => {
                const session = await open(edge, 'underline')
                try {
                    const unused = await query(session, [
                        'italic',
                        'alpha:block',
                    ])
                    await commit(session, 'underline beta:flex')
                    const warm = await query(session, ['italic', 'alpha:block'])
                    assert.equal(warm.get('italic'), unused.get('italic'))
                    await commit(session, 'underline beta:flex italic')
                    const used = await query(session, ['italic'])
                    assert.equal(used.get('italic'), unused.get('italic'))
                    assert.match(
                        used.get('italic') ?? '',
                        /font-style:\s*italic/u
                    )
                } finally {
                    await session.dispose()
                }
            }
        )
    }
)
