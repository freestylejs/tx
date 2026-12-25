import assert from 'node:assert/strict'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

// Shared nodes (session reference F): `rules` is printed output as it is, and unused answers are sliced from a
// sheet of that call alone, which prints the committed candidates plus the call's candidates. Candidates of one call
// that print into one shared node each get that whole node; an answer never depends on earlier calls. Two custom
// variants make `alpha:block` and `beta:flex` print one selector, which is that case.
const OVERLAPPING = [
    '@tailwind utilities;',
    '@custom-variant alpha (&.beta\\:flex);',
    '@custom-variant beta (.alpha\\:block&);',
].join('\n')

async function open(edge: Edge) {
    const root = edgeProject(edge, {
        'tx.config.ts':
            "export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n",
        'app.css': OVERLAPPING,
        'app.ts': 'export const classes = "underline"\n',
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
    const before = session.current().revision
    const css = session.css('app')
    const answer = await session.candidates('app', {
        kinds: ['rules'],
        candidates,
    })
    assert.equal(answer.revision, before)
    assert.equal(session.css('app'), css)
    return new Map(
        candidates.map((candidate, index) => [
            candidate,
            answer.results.rules[index]?.css ?? '',
        ])
    )
}

function assertSharedByBoth(answers: ReadonlyMap<string, string>): void {
    const alpha = answers.get('alpha:block') ?? ''
    const beta = answers.get('beta:flex') ?? ''
    for (const css of [alpha, beta]) {
        assert.match(css, /display:\s*block/u)
        assert.match(css, /display:\s*flex/u)
    }
    assert.equal(alpha, beta)
}

describe.each(['4.0.0', '4.3.5'] as const)(
    'candidates that print one shared node on Tailwind %s',
    (edge) => {
        // architecture §7: a cold session start derives the entry’s committed knowledge before candidate queries.
        test(
            'asked together both get the whole shared node; asked alone, each answer is the same whatever came before',
            { timeout: 180_000 },
            async () => {
                const forward = await open(edge)
                const reverse = await open(edge)
                const together = await open(edge)
                try {
                    const first = await query(forward, ['alpha:block'])
                    // Asked alone, alpha:block's call prints no beta:flex.
                    assert.match(
                        first.get('alpha:block') ?? '',
                        /display:\s*block/u
                    )
                    assert.doesNotMatch(
                        first.get('alpha:block') ?? '',
                        /display:\s*flex/u
                    )
                    assertSharedByBoth(
                        await query(forward, ['alpha:block', 'beta:flex'])
                    )
                    assertSharedByBoth(
                        await query(forward, ['alpha:block', 'beta:flex'])
                    )
                    // Asked alone again after the shared call, each candidate's answer is its first one.
                    assert.equal(
                        (await query(forward, ['alpha:block'])).get(
                            'alpha:block'
                        ),
                        first.get('alpha:block')
                    )
                    const betaAlone = (await query(forward, ['beta:flex'])).get(
                        'beta:flex'
                    )
                    assert.match(betaAlone ?? '', /display:\s*flex/u)
                    assert.doesNotMatch(betaAlone ?? '', /display:\s*block/u)

                    await query(reverse, ['beta:flex'])
                    assertSharedByBoth(
                        await query(reverse, ['alpha:block', 'beta:flex'])
                    )

                    assertSharedByBoth(
                        await query(together, ['alpha:block', 'beta:flex'])
                    )
                    assert.equal(
                        (await query(forward, ['alpha:block'])).get(
                            'alpha:block'
                        ),
                        (await query(together, ['alpha:block'])).get(
                            'alpha:block'
                        )
                    )
                } finally {
                    await Promise.all([
                        forward.dispose(),
                        reverse.dispose(),
                        together.dispose(),
                    ])
                }
            }
        )
    }
)
