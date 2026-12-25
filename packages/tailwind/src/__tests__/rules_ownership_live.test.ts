import assert from 'node:assert/strict'
import { parse } from 'postcss'
import { test } from 'vitest'
import { PrintedSheet } from '../evidence/candidate_rules.ts'
import { holdsClass } from '../evidence/class_tokens.ts'
import { sliceIsolatedPrintedRules } from '../evidence/css_slice.ts'
import { loadEdgeWithCompiler } from './edges.ts'
import { FixtureProject, hostFor } from './fixture_project.ts'

// Matching authored nodes are
// retained as printed, even when Tailwind coalesces them with generated CSS.
test.each(['4.0.0', '4.3.5'] as const)(
    'rules retain coalesced authored output, including imports, on %s',
    async (edge) => {
        const project = FixtureProject.create(edge, {
            'entry.css': [
                '@import "tailwindcss/theme.css";',
                '@import "tailwindcss/utilities.css";',
                '@import "./authored.css";',
                '.p-4 { padding: calc(var(--spacing) * 4); }',
                '.p-5 { padding: calc(var(--spacing) * 5); color: red; }',
                '.p-11 { color: red; }',
                '.not-a-utility { color: blue; }',
                '@layer utilities { .p-6 { padding: calc(var(--spacing) * 6); } }',
                '@layer utilities { .p-7 { padding: calc(var(--spacing) * 7); color: red; } }',
                '@utility custom-owned { & > * { margin: 13px; } }',
                '@custom-variant owned (&:where(.enabled *));',
                ...(edge === '4.3.5'
                    ? [
                          '@source inline("p-4");',
                          '@variant hover { .block { color: red; } }',
                      ]
                    : []),
            ].join('\n'),
            'authored.css': [
                '.p-8 { padding: calc(var(--spacing) * 8); color: red; }',
                ...(edge === '4.3.5'
                    ? ['@source inline("p-8");', '@source inline("p-10");']
                    : []),
            ].join('\n'),
        })
        const host = hostFor(project)
        try {
            await host.loadState(project.root, project.entry())
            await host.level1(project.root)
            await host.level2()
            const used = [
                'p-4',
                'p-5',
                'p-6',
                'p-7',
                'p-8',
                'block',
                'bg-red-500/50',
            ]
            const committed = {
                css: (await host.build(used)).result.css,
                candidates: used,
            }
            const requested = [
                ...used,
                'hover:p-9',
                'custom-owned',
                'owned:p-4',
                'p-11',
                ...(edge === '4.3.5' ? ['p-10'] : []),
            ]
            const { result } = await host.facts(requested, {
                rules: true,
                committedRules: committed,
            })
            for (const candidate of requested) {
                const css = result.rules?.[candidate]
                assert.ok(css, candidate)
                assert.doesNotMatch(css, /\.not-a-utility/u, candidate)
            }
            for (const n of [4, 5, 6, 7, 8]) {
                const css = result.rules?.['p-' + n] ?? ''
                // Tailwind 4.0 may keep duplicate nodes that 4.3 coalesces.
                // The committed sheet, not an assumed declaration count, is the oracle.
                assert.deepEqual(
                    printedRules(css, 'p-' + n),
                    printedRules(committed.css, 'p-' + n)
                )
                assert.match(
                    css,
                    new RegExp(
                        'padding: calc\\(var\\(--spacing\\) \\* ' + n + '\\)',
                        'u'
                    )
                )
            }
            for (const n of [5, 7, 8, 11])
                assert.match(result.rules?.['p-' + n] ?? '', /color:\s*red/u)
            assert.match(result.rules?.['p-6'] ?? '', /@layer utilities/u)
            assert.match(result.rules?.['p-7'] ?? '', /@layer utilities/u)
            // An authored-only selector in the committed sheet is not proof
            // that the candidate was generated there. Query its actual utility.
            assert.doesNotMatch(committed.css, /\.p-11\s*\{[^}]*padding:/u)
            assert.match(result.rules?.['p-11'] ?? '', /padding:/u)
            assert.match(
                result.rules?.['hover:p-9'] ?? '',
                /@media \(hover: hover\)/u
            )
            assert.match(result.rules?.['custom-owned'] ?? '', /margin: 13px/u)
            assert.match(result.rules?.['owned:p-4'] ?? '', /enabled/u)
            assert.match(result.rules?.block ?? '', /display: block/u)
            if (edge === '4.3.5') {
                assert.match(
                    result.rules?.['bg-red-500/50'] ?? '',
                    /color-mix\(in srgb/u
                )
                assert.match(result.rules?.['p-10'] ?? '', /padding:/u)
                assert.match(result.rules?.block ?? '', /color:\s*red/u)
            }
            assert.equal((await host.build(used)).result.css, committed.css)
            const next = (await host.build(requested)).result.css
            const after = await host.facts(requested, {
                rules: true,
                committedRules: { css: next, candidates: requested },
            })
            for (const candidate of requested) {
                const before = result.rules?.[candidate]
                const now = after.result.rules?.[candidate]
                assert.ok(before, candidate)
                assert.ok(now, candidate)
                assert.deepEqual(
                    printedRules(now, candidate),
                    printedRules(next, candidate)
                )
                assert.deepEqual(
                    printedRules(before, candidate),
                    printedRules(now, candidate)
                )
            }
        } finally {
            await host.dispose()
            project.dispose()
        }
    },
    // architecture §7: a cold host builds the two knowledge levels on each installed edge.
    120_000
)

// Identical selectors share
// printed nodes, but an extra authored alpha selector belongs to alpha.
// 4.0 retains nested selectors; 4.3 flattens and coalesces them.
test.each(['4.0.0', '4.3.5'] as const)(
    'overlapping custom variants retain shared printed nodes and matching authored rules on %s',
    async (edge) => {
        const project = FixtureProject.create(edge, {
            'entry.css': [
                '@tailwind utilities;',
                String.raw`@custom-variant alpha (&.beta\:flex);`,
                String.raw`@custom-variant beta (.alpha\:block&);`,
                String.raw`.alpha\:block { color: red; }`,
            ].join('\n'),
        })
        const host = hostFor(project)
        try {
            for (const order of [
                ['alpha:block', 'beta:flex'],
                ['beta:flex', 'alpha:block'],
            ]) {
                await host.loadState(project.root, project.entry())
                await host.level1(project.root)
                await host.level2()
                const candidates = [...order, 'underline']
                const css = (await host.build(candidates)).result.css
                assert.match(css, /color: red/u)
                assert.match(css, /text-decoration-line: underline/u)
                const committed = { css, candidates }
                // Both used queries and a subsequent batch read the same committed sheet.
                for (const candidate of candidates)
                    await host.facts([candidate], {
                        rules: true,
                        committedRules: committed,
                    })
                const { result } = await host.facts(candidates, {
                    rules: true,
                    committedRules: committed,
                })
                const alpha = result.rules?.['alpha:block']
                const beta = result.rules?.['beta:flex']
                assert.ok(alpha)
                assert.ok(beta)
                for (const rule of [alpha, beta]) {
                    assert.doesNotMatch(
                        rule,
                        /text-decoration-line: underline/u
                    )
                    assert.match(rule, /\.alpha\\:block/u)
                    assert.match(rule, /\.beta\\:flex/u)
                }
                if (edge === '4.3.5') {
                    assert.match(
                        css,
                        /\.alpha\\:block\.beta\\:flex\s*\{\s*display: block;\s*display: flex;/u
                    )
                    assert.match(alpha, /display: block;\s*display: flex;/u)
                    assert.match(beta, /display: block;\s*display: flex;/u)
                } else {
                    // Each class appears in both nested variant rules.
                    assert.match(alpha, /display: block/u)
                    assert.match(alpha, /display: flex/u)
                    assert.match(beta, /display: flex/u)
                    assert.match(beta, /display: block/u)
                }
                assert.match(alpha, /color: red/u)
                assert.doesNotMatch(beta, /color: red/u)
                for (const candidate of order) {
                    assert.deepEqual(
                        printedRules(
                            result.rules?.[candidate] ?? '',
                            candidate
                        ),
                        printedRules(css, candidate)
                    )
                }
                assert.match(
                    result.rules?.underline ?? '',
                    /text-decoration-line: underline/u
                )
                for (const candidate of order) {
                    const repeated = await host.facts([candidate], {
                        rules: true,
                        committedRules: committed,
                    })
                    assert.equal(
                        repeated.result.rules?.[candidate],
                        result.rules?.[candidate]
                    )
                }
            }
        } finally {
            await host.dispose()
            project.dispose()
        }
    },
    // architecture §7: cold host knowledge is loaded independently for both query orders.
    120_000
)

/** Test oracle: compare the actual matched rule bodies from the printed sheet. */
function printedRules(css: string, candidate: string): string[] {
    const rules: string[] = []
    parse(css).walkRules((rule) => {
        if (holdsClass(rule.selector, candidate)) rules.push(rule.toString())
    })
    return rules
}

test.each(['4.0.0', '4.3.5'] as const)(
    'unused shared-node query fallback matches base’s fresh-compiler output on %s',
    async (edge) => {
        const entryCss = [
            '@tailwind utilities;',
            String.raw`@custom-variant alpha (&.beta\:flex);`,
            String.raw`@custom-variant beta (.alpha\:block&);`,
            String.raw`.alpha\:block { color: red; }`,
        ].join('\n')
        const project = FixtureProject.create(edge, { 'entry.css': entryCss })
        const host = hostFor(project)
        const { compile } = await loadEdgeWithCompiler(edge, entryCss)
        try {
            const cases: readonly {
                readonly committed: readonly string[]
                readonly asked: string
            }[] = [
                {
                    committed: ['alpha:block', 'underline'],
                    asked: 'beta:flex',
                },
                {
                    committed: ['beta:flex', 'underline'],
                    asked: 'alpha:block',
                },
            ]
            for (const { committed, asked } of cases) {
                await host.loadState(project.root, project.entry())
                await host.level1(project.root)
                await host.level2()
                const committedCss = (await host.build([...committed])).result
                    .css
                const smallCss = (await compile()).build([asked])
                assert.equal(
                    sliceIsolatedPrintedRules(smallCss, [asked], committedCss),
                    null
                )
                const baseCss = (await compile()).build([
                    ...new Set([...committed, asked]),
                ])
                const expected = new PrintedSheet(baseCss).slice(asked)
                const { result } = await host.facts([asked], {
                    rules: true,
                    committedRules: {
                        css: committedCss,
                        candidates: committed,
                    },
                })
                assert.equal(result.rules?.[asked], expected)
            }
        } finally {
            await host.dispose()
            project.dispose()
        }
    },
    // architecture §7: a cold host builds the two knowledge levels on each installed edge.
    120_000
)
