import assert from 'node:assert/strict'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { classSelector, cssClassFacts } from '@tailwind-x/tailwind'
import { describe, test } from 'vitest'
import { createDevelopmentBuildSession } from '../api/development_session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const CANDIDATES = [
    'p-9',
    'hover:p-9',
    'md:p-9',
    'dark:shadow-none',
    'space-x-4',
    'border-2',
    'shadow-sm',
    'font-semibold',
    '!p-9',
    'p-[13px]',
    'custom-nested',
    'theme:p-9',
    'bg-red-500/50',
    'ring-black/5',
    'p-banana',
] as const

const CSS = [
    '@import "tailwindcss";',
    '@utility custom-nested {',
    '    color: red;',
    '    & > * {',
    '        margin: 0;',
    '    }',
    '}',
    '@custom-variant theme (&:where([data-theme=dark], [data-theme=dark] *));',
].join('\n')

const source = (classes: readonly string[]) =>
    'export const classes = ' + JSON.stringify(classes.join(' ')) + '\n'

/** Compares the actual printed wrappers, including layers. */
function declarationTrace(facts: ReturnType<typeof cssClassFacts>) {
    return facts.entries.flatMap((entry) =>
        entry.declarations.map((declaration) => ({
            ...declaration,
            path: [
                ...(entry.topSelector === null ? [] : [entry.topSelector]),
                ...declaration.path,
            ],
        }))
    )
}

function candidateDeclarationsFromSheet(candidate: string, css: string) {
    return declarationTrace(cssClassFacts(candidate, css)).filter(
        (declaration) =>
            declaration.path.every(
                (step) =>
                    step === '@layer utilities' ||
                    step.startsWith('@') ||
                    step.includes('&')
            )
    )
}

for (const edge of EDGES)
    describe('candidate rules on Tailwind ' + edge, () => {
        test(
            'answers unused and committed candidates with the same full, isolated Tailwind rules',
            // architecture §7: the cold session start derives the entry’s committed knowledge before candidate queries.
            { timeout: 180_000 },
            async () => {
                const root = edgeProject(edge, {
                    'tx.config.ts':
                        "export default { entries: { app: { css: './app.css', include: ['./app.ts'] } } }\n",
                    'app.css': CSS,
                    'app.ts': source(['p-4']),
                })
                const session = createDevelopmentBuildSession({
                    rootDirectory: root,
                    config: { kind: 'file', file: 'tx.config.ts' },
                })
                try {
                    await session.start()
                    const initial = session.current()
                    const initialCss = session.css('app')
                    const unused = await session.candidates('app', {
                        kinds: ['rules'],
                        candidates: CANDIDATES,
                    })
                    assert.equal(unused.revision, initial.revision)
                    assert.equal(
                        unused.resolvedStateDigest,
                        initial.entries.get('app')?.resolvedStateDigest
                    )
                    assert.equal(session.current().revision, initial.revision)
                    assert.equal(session.css('app'), initialCss)
                    assert.ok(Object.isFrozen(unused))
                    assert.ok(Object.isFrozen(unused.results))
                    assert.ok(Object.isFrozen(unused.results.rules))
                    const unusedRules = new Map<
                        string,
                        (typeof unused.results.rules)[number] | undefined
                    >(
                        CANDIDATES.map((candidate, index) => [
                            candidate,
                            unused.results.rules[index],
                        ])
                    )
                    for (const [index, candidate] of CANDIDATES.entries()) {
                        const result = unused.results.rules[index]
                        if (candidate === 'p-banana') {
                            assert.equal(result, null)
                            continue
                        }
                        assert.ok(result, candidate)
                        assert.ok(Object.isFrozen(result), candidate)
                        assert.equal(
                            Object.getPrototypeOf(result),
                            Object.prototype,
                            candidate
                        )
                        assert.equal(result.candidate, candidate)
                        assert.ok(result.css.length > 0, candidate)
                        assert.match(result.css, /@layer utilities/u, candidate)
                        const facts = cssClassFacts(candidate, result.css)
                        assert.ok(facts.entries.length > 0, candidate)
                        assert.deepEqual(facts.extraRoots, [], candidate)
                    }

                    await session.apply({
                        changes: [
                            {
                                kind: 'update',
                                file: 'app.ts',
                                source: source(CANDIDATES),
                            },
                        ],
                    })
                    const snapshot = session.current()
                    const committedCss = session.css('app')
                    assert.notEqual(snapshot.revision, initial.revision)
                    assert.equal(
                        snapshot.entries.get('app')?.resolvedStateDigest,
                        initial.entries.get('app')?.resolvedStateDigest
                    )
                    const after = await session.candidates('app', {
                        kinds: ['rules'],
                        candidates: CANDIDATES,
                    })
                    assert.equal(
                        after.resolvedStateDigest,
                        unused.resolvedStateDigest
                    )
                    for (const [index, candidate] of CANDIDATES.entries()) {
                        assert.deepEqual(
                            after.results.rules[index],
                            unused.results.rules[index]
                        )
                        const result = after.results.rules[index]
                        if (result === null) continue
                        assert.ok(result, candidate)
                        const built = candidateDeclarationsFromSheet(
                            candidate,
                            committedCss
                        )
                        const actualFacts = cssClassFacts(candidate, result.css)
                        const actual = declarationTrace(actualFacts)
                        assert.deepEqual(
                            actual,
                            built,
                            candidate + ' rules must match the committed sheet'
                        )
                        assert.deepEqual(actualFacts.extraRoots, [])
                        const single = await session.candidates('app', {
                            kinds: ['rules'],
                            candidates: [candidate],
                        })
                        assert.deepEqual(single.results.rules[0], result)
                    }

                    const forCandidate = (candidate: string): string => {
                        const result = unusedRules.get(candidate)
                        assert.ok(result, candidate)
                        return result.css
                    }
                    assert.match(
                        forCandidate('hover:p-9'),
                        /@media \(hover: hover\)/u
                    )
                    assert.match(forCandidate('md:p-9'), /@media/u)
                    assert.match(
                        forCandidate('dark:shadow-none'),
                        /prefers-color-scheme/u
                    )
                    assert.match(forCandidate('space-x-4'), /\.space-x-4/u)
                    assert.match(
                        forCandidate('space-x-4'),
                        edge === '4.0.0'
                            ? /:where\(& > :not\(:last-child\)\)/u
                            : /:where\(\.space-x-4 > :not\(:last-child\)\)/u
                    )
                    assert.match(forCandidate('!p-9'), /!important/u)
                    assert.match(forCandidate('p-[13px]'), /13px/u)
                    assert.match(
                        forCandidate('custom-nested'),
                        /\.custom-nested/u
                    )
                    assert.match(forCandidate('custom-nested'), /> \*/u)
                    assert.match(forCandidate('theme:p-9'), /data-theme/u)
                    for (const candidate of [
                        'border-2',
                        'shadow-sm',
                        'font-semibold',
                        'space-x-4',
                    ]) {
                        assert.doesNotMatch(
                            forCandidate(candidate),
                            /@property|@layer properties|@layer theme|@theme/u
                        )
                    }

                    const classified = await session.candidates('app', {
                        kinds: ['classify'],
                        candidates: ['bg-red-500/50', 'ring-black/5'],
                    })
                    for (const [index, candidate] of [
                        'bg-red-500/50',
                        'ring-black/5',
                    ].entries()) {
                        const classification =
                            classified.results.classify[index]
                        assert.ok(classification, candidate)
                        assert.deepEqual(classification.omitted, [])
                        assert.match(
                            classification.css ?? '',
                            /color-mix\(in oklab/u
                        )
                        assert.doesNotMatch(
                            classification.css ?? '',
                            /color-mix\(in srgb/u
                        )
                        const rules = forCandidate(candidate)
                        const builtDeclarations =
                            candidateDeclarationsFromSheet(
                                candidate,
                                committedCss
                            )
                        const fallback = builtDeclarations.findIndex(
                            (declaration) =>
                                declaration.value.includes('color-mix(in srgb')
                        )
                        const refinement = builtDeclarations.findIndex(
                            (declaration) =>
                                declaration.value.includes('color-mix(in oklab')
                        )
                        assert.equal(
                            fallback >= 0,
                            edge === '4.3.5',
                            edge + ' ' + candidate + ' built-sheet fallback'
                        )
                        assert.ok(refinement >= 0, candidate)
                        assert.match(rules, /color-mix\(in oklab/u)
                        if (fallback >= 0) {
                            const fallbackDeclaration =
                                builtDeclarations[fallback]
                            const refinementDeclaration =
                                builtDeclarations[refinement]
                            assert.ok(fallbackDeclaration, candidate)
                            assert.ok(refinementDeclaration, candidate)
                            assert.ok(refinement > fallback, candidate)
                            assert.equal(
                                fallbackDeclaration.path.some((step) =>
                                    step.startsWith('@supports')
                                ),
                                false,
                                candidate
                            )
                            assert.ok(
                                refinementDeclaration.path.some((step) =>
                                    step.startsWith('@supports')
                                ),
                                candidate
                            )
                            assert.match(rules, /color-mix\(in srgb/u)
                            assert.match(rules, /@supports/u)
                        } else {
                            assert.doesNotMatch(rules, /color-mix\(in srgb/u)
                        }
                        assert.deepEqual(
                            declarationTrace(cssClassFacts(candidate, rules)),
                            builtDeclarations
                        )
                        assert.ok(
                            cssClassFacts(
                                candidate,
                                classSelector(candidate) +
                                    ' { ' +
                                    (classification.css ?? '') +
                                    ' }'
                            ).entries.length > 0
                        )
                    }
                } finally {
                    await session.dispose()
                }
            }
        )
    })
