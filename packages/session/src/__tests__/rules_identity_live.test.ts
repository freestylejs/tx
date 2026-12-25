import assert from 'node:assert/strict'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

// Session reference F: `rules` is printed output as it is. A rule belongs to a candidate by class-token identity, and its keyframes are the printed
// `@keyframes` its declaration values name, through `var()`. These tests use the built public session on both edges.
const EDGES = ['4.0.0', '4.3.5'] as const

/** The `css` of the answer at `index`; a missing or null answer fails the test. */
function answerAt(
    results: readonly (null | { readonly css: string })[],
    index: number
): string {
    const result = results[index]
    if (result === null || result === undefined)
        assert.fail(`no rules answer at ${index}`)
    return result.css
}

async function open(edge: Edge, css: string, classes: string) {
    const root = edgeProject(edge, {
        'tx.config.ts':
            "export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n",
        'app.css': css,
        'app.ts': 'export const classes = ' + JSON.stringify(classes) + '\n',
    })
    const session = createDevelopmentBuildSession({
        rootDirectory: root,
        config: { kind: 'file', file: 'tx.config.ts' },
    })
    await session.start()
    return session
}

describe.each(EDGES)('rules by class-token identity on Tailwind %s', (edge) => {
    // architecture §7: a cold session start derives the entry’s committed knowledge before candidate queries.
    test(
        'an escaped class selector is the class and an attribute value is not',
        { timeout: 180_000 },
        async () => {
            const session = await open(
                edge,
                [
                    '@import "tailwindcss";',
                    '.p-4 { color: red; }',
                    '[data-code=".p-4"] { outline-color: blue; }',
                    '.\\70 -4 { outline-color: green; }',
                ].join('\n'),
                'p-4'
            )
            try {
                const committed = session.css('app')
                assert.match(committed, /\[data-code/u)
                const answer = await session.candidates('app', {
                    kinds: ['rules'],
                    candidates: ['p-4', 'p-5'],
                })
                const used = answer.results.rules[0]?.css ?? ''
                assert.match(used, /padding:/u)
                assert.match(used, /color:\s*red/u)
                assert.match(used, /outline-color:\s*green/u)
                assert.doesNotMatch(used, /data-code|outline-color:\s*blue/u)
                const unused = answer.results.rules[1]?.css ?? ''
                assert.match(unused, /\.p-5\s*\{/u)
                assert.doesNotMatch(unused, /\.p-4|data-code/u)
            } finally {
                await session.dispose()
            }
        }
    )

    test(
        'built-in animation keyframes come with the used and the unused class',
        { timeout: 180_000 },
        async () => {
            const session = await open(
                edge,
                '@import "tailwindcss";',
                'animate-spin'
            )
            try {
                const committed = session.css('app')
                assert.match(committed, /@keyframes spin\b/u)
                const answer = await session.candidates('app', {
                    kinds: ['rules'],
                    candidates: ['animate-spin', 'animate-ping'],
                })
                const spin = answer.results.rules[0]?.css ?? ''
                const ping = answer.results.rules[1]?.css ?? ''
                assert.match(spin, /\.animate-spin\s*\{/u)
                assert.match(spin, /@keyframes spin\b/u)
                assert.doesNotMatch(spin, /@keyframes ping\b/u)
                assert.match(ping, /\.animate-ping\s*\{/u)
                assert.match(ping, /@keyframes ping\b/u)
                assert.doesNotMatch(ping, /@keyframes spin\b/u)
            } finally {
                await session.dispose()
            }
        }
    )

    test(
        'a theme animation and a custom utility keep their own keyframes',
        { timeout: 180_000 },
        async () => {
            const session = await open(
                edge,
                [
                    '@import "tailwindcss";',
                    '@theme {',
                    '  --animate-wiggle: wiggle 1s ease-in-out infinite;',
                    '  @keyframes wiggle { 50% { rotate: 3deg; } }',
                    '}',
                    '@utility spinner { animation: spinner-kf 1s linear infinite; }',
                    '@keyframes spinner-kf { to { rotate: 360deg; } }',
                    '@keyframes bystander { to { opacity: 0; } }',
                ].join('\n'),
                'spinner'
            )
            try {
                const answer = await session.candidates('app', {
                    kinds: ['rules'],
                    candidates: ['spinner', 'animate-wiggle'],
                })
                const spinner = answer.results.rules[0]?.css ?? ''
                const wiggle = answer.results.rules[1]?.css ?? ''
                assert.match(spinner, /@keyframes spinner-kf\b/u)
                assert.doesNotMatch(spinner, /bystander|wiggle/u)
                assert.match(wiggle, /@keyframes wiggle\b/u)
                assert.doesNotMatch(wiggle, /bystander|spinner-kf/u)
            } finally {
                await session.dispose()
            }
        }
    )

    // A keyframes name is compared by CSS token value, so a quoted name reached through a printed
    // var() chain names the same `@keyframes` as an identifier, for used and unused candidates alike.
    test(
        'quoted keyframes names follow printed var() chains for used and unused utilities',
        { timeout: 180_000 },
        async () => {
            const session = await open(
                edge,
                [
                    '@tailwind utilities;',
                    ':root { --probe-start: var(--probe-end); --probe-end: "probe-wave"; --probe-other: "probe-other-wave"; }',
                    '@utility probe-animation { animation-name: var(--probe-start); animation-duration: 1s; }',
                    '@utility probe-unused { animation-name: var(--probe-other); animation-duration: 1s; }',
                    '@keyframes "probe-wave" { to { opacity: .25; } }',
                    '@keyframes "probe-other-wave" { to { opacity: .5; } }',
                    '@keyframes bystander { to { opacity: 0; } }',
                ].join('\n'),
                'probe-animation'
            )
            try {
                assert.match(session.css('app'), /@keyframes ["']?probe-wave/u)
                const answer = await session.candidates('app', {
                    kinds: ['rules'],
                    candidates: ['probe-animation', 'probe-unused'],
                })
                const used = answer.results.rules[0]?.css ?? ''
                const unused = answer.results.rules[1]?.css ?? ''
                assert.match(used, /\.probe-animation\s*\{/u)
                assert.match(used, /@keyframes ["']?probe-wave["']?\s*\{/u)
                assert.doesNotMatch(used, /probe-other-wave|bystander/u)
                assert.match(unused, /\.probe-unused\s*\{/u)
                assert.match(
                    unused,
                    /@keyframes ["']?probe-other-wave["']?\s*\{/u
                )
                assert.doesNotMatch(
                    unused,
                    /@keyframes ["']?probe-wave|bystander/u
                )
            } finally {
                await session.dispose()
            }
        }
    )

    // A `content` label that spells an animation's name is a
    // different utility. Its answer is byte-identical across queries and to its committed slice, with no keyframes.
    test(
        'a content label named like an animation keeps no keyframes at any query or commit',
        { timeout: 180_000 },
        async () => {
            const label = "before:content-['loading']"
            const session = await open(
                edge,
                [
                    '@import "tailwindcss";',
                    '@theme {',
                    '  --animate-loading: loading 1s ease-in-out infinite;',
                    '  @keyframes loading { 50% { opacity: .4; } }',
                    '}',
                ].join('\n'),
                'p-4'
            )
            const rules = async (candidate: string): Promise<string> => {
                const revision = session.current().revision
                const answer = await session.candidates('app', {
                    kinds: ['rules'],
                    candidates: [candidate],
                })
                assert.equal(answer.revision, revision)
                return answer.results.rules[0]?.css ?? ''
            }
            try {
                const only = await rules(label)
                const animation = await rules('animate-loading')
                const later = await rules(label)
                assert.match(only, /content:/u)
                assert.doesNotMatch(only, /@keyframes/u)
                assert.match(animation, /\.animate-loading\s*\{/u)
                assert.match(animation, /@keyframes loading\b/u)
                assert.doesNotMatch(animation, /content:/u)
                assert.equal(later, only)
                await session.apply({
                    changes: [
                        {
                            kind: 'update',
                            file: 'app.ts',
                            source:
                                'export const classes = ' +
                                JSON.stringify('p-4 animate-loading ' + label) +
                                '\n',
                        },
                    ],
                })
                assert.equal(await rules(label), only)
                assert.match(
                    await rules('animate-loading'),
                    /@keyframes loading\b/u
                )
            } finally {
                await session.dispose()
            }
        }
    )

    // Which token of the `animation` shorthand is the name is defined by CSS
    // Animations Level 1, so the stock spinner's `linear` timing keyword never attaches an authored `@keyframes linear`.
    test(
        'a timing keyword in the animation shorthand is not a keyframes name, on the used and the unused path',
        { timeout: 180_000 },
        async () => {
            const session = await open(
                edge,
                [
                    '@import "tailwindcss";',
                    '@keyframes linear { from { transform: scaleX(0); } to { transform: scaleX(1); } }',
                    '@utility animate-progress { animation-name: linear; animation-duration: 1s; }',
                ].join('\n'),
                'animate-spin animate-progress'
            )
            try {
                const answer = await session.candidates('app', {
                    kinds: ['rules'],
                    candidates: [
                        'animate-spin',
                        'hover:animate-spin',
                        'animate-progress',
                    ],
                })
                const used = answerAt(answer.results.rules, 0)
                const unused = answerAt(answer.results.rules, 1)
                const progress = answerAt(answer.results.rules, 2)
                for (const css of [used, unused]) {
                    assert.match(css, /animation:\s*var\(--animate-spin\)/u)
                    assert.match(css, /@keyframes spin\b/u)
                    assert.doesNotMatch(css, /@keyframes linear\b/u)
                }
                assert.match(progress, /animation-name:\s*linear/u)
                assert.match(progress, /@keyframes linear\b/u)
                assert.doesNotMatch(progress, /@keyframes spin\b/u)
            } finally {
                await session.dispose()
            }
        }
    )

    // CSS Custom Properties Level 1 §3 preserves the boundary after var().
    test(
        'a variable’s duration and the adjacent animation name stay separate on both routes',
        { timeout: 180_000 },
        async () => {
            const session = await open(
                edge,
                [
                    '@import "tailwindcss";',
                    ':root { --enter-duration: 350ms; }',
                    '@utility animate-entry { animation: var(--enter-duration)enter ease both; }',
                    '@keyframes enter { from { opacity: 0; } }',
                ].join('\n'),
                'p-4'
            )
            try {
                const query = {
                    kinds: ['rules'],
                    candidates: ['animate-entry'],
                } as const
                const unused = await session.candidates('app', query)
                await session.apply({
                    changes: [
                        {
                            kind: 'update',
                            file: 'app.ts',
                            source: 'export const classes = "p-4 animate-entry"\n',
                        },
                    ],
                })
                assert.match(session.css('app'), /@keyframes enter\b/u)
                const used = await session.candidates('app', query)
                const slices = [
                    answerAt(unused.results.rules, 0),
                    answerAt(used.results.rules, 0),
                ]
                for (const css of slices)
                    assert.match(
                        css,
                        /animation:\s*var\(--enter-duration\)enter ease both/u
                    )
                assert.deepEqual(
                    slices.map((css) =>
                        [...css.matchAll(/@keyframes ([\w-]+)/gu)].map(
                            (match) => match[1]
                        )
                    ),
                    [['enter'], ['enter']]
                )
                assert.equal(slices[0], slices[1])
            } finally {
                await session.dispose()
            }
        }
    )

    // Session reference F: a cycle is a
    // property met again on one substitution chain, so properties printed under different selectors that refer to each
    // other only across elements keep their keyframes, as Chromium runs them.
    test(
        'a token scaled through an alias in another selector keeps its keyframes on both routes',
        { timeout: 180_000 },
        async () => {
            const session = await open(
                edge,
                [
                    '@import "tailwindcss";',
                    ':root { --duration: 200ms; --motion-duration: var(--duration); }',
                    '.slow { --duration: calc(var(--motion-duration) * 2); }',
                    ':root { --x: fade; --y: var(--x); }',
                    '.alt { --x: var(--y); }',
                    '@utility animate-pop { animation: pop var(--motion-duration) both; }',
                    '@utility animate-y { animation: var(--y) 1s; }',
                    '@keyframes pop { to { opacity: 0.5; } }',
                    '@keyframes fade { to { opacity: 0.5; } }',
                ].join('\n'),
                'p-4'
            )
            try {
                const query = {
                    kinds: ['rules'],
                    candidates: ['animate-pop', 'animate-y'],
                } as const
                const unused = await session.candidates('app', query)
                await session.apply({
                    changes: [
                        {
                            kind: 'update',
                            file: 'app.ts',
                            source: 'export const classes = "p-4 animate-pop animate-y"\n',
                        },
                    ],
                })
                const used = await session.candidates('app', query)
                const keyframes = (css: string): readonly string[] =>
                    [...css.matchAll(/@keyframes ([\w-]+)/gu)].map(
                        (match) => match[1] ?? ''
                    )
                assert.deepEqual(
                    [unused, used].map((answer) => [
                        keyframes(answerAt(answer.results.rules, 0)),
                        keyframes(answerAt(answer.results.rules, 1)),
                    ]),
                    [
                        [['pop'], ['fade']],
                        [['pop'], ['fade']],
                    ]
                )
                assert.deepEqual(used.results.rules, unused.results.rules)
            } finally {
                await session.dispose()
            }
        }
    )

    test(
        'an animation list extended through an alias in another selector keeps both keyframes on both routes',
        { timeout: 180_000 },
        async () => {
            const session = await open(
                edge,
                [
                    '@import "tailwindcss";',
                    ':root { --anims: base-fade 1s; --base-anims: var(--anims); }',
                    '.special { --anims: var(--base-anims), wiggle 1s; }',
                    '@utility animate-extend { animation: var(--anims); }',
                    '@keyframes base-fade { to { opacity: 0.5; } }',
                    '@keyframes wiggle { to { opacity: 0.5; } }',
                ].join('\n'),
                'p-4'
            )
            try {
                const query = {
                    kinds: ['rules'],
                    candidates: ['animate-extend'],
                } as const
                const unused = await session.candidates('app', query)
                await session.apply({
                    changes: [
                        {
                            kind: 'update',
                            file: 'app.ts',
                            source: 'export const classes = "p-4 animate-extend"\n',
                        },
                    ],
                })
                const used = await session.candidates('app', query)
                const keyframes = (css: string): readonly string[] =>
                    [...css.matchAll(/@keyframes ([\w-]+)/gu)]
                        .map((match) => match[1] ?? '')
                        .sort()
                assert.deepEqual(
                    [unused, used].map((answer) =>
                        keyframes(answerAt(answer.results.rules, 0))
                    ),
                    [
                        ['base-fade', 'wiggle'],
                        ['base-fade', 'wiggle'],
                    ]
                )
                assert.deepEqual(used.results.rules, unused.results.rules)
            } finally {
                await session.dispose()
            }
        }
    )
})
