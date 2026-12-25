import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { loadEdgeWithCompiler } from '../__tests__/edges.ts'
import { PrintedSheet } from './candidate_rules.ts'
import { hasUnquotedUrl, isKeyframesAtRuleName } from './css_scan.ts'
import {
    collectSelectorClasses,
    sliceIsolatedPrintedRules,
    slicePrintedRules,
} from './css_slice.ts'

const smallSheetFor = (name: string) =>
    `/*! header */\n@layer utilities {\n  .${name} {\n    display: block;\n  }\n}\n`

describe('slicePrintedRules byte identity', () => {
    test('matches PrintedSheet across comments, nesting, escapes, attributes, and keyframes', () => {
        const css = [
            '/*! header comment */',
            '@layer properties;',
            '@layer theme, base, components, utilities;',
            '@layer utilities {',
            '  /* leading comment */',
            '  .p-4 {',
            '    padding: 1rem;',
            '  }',
            '  .\\70 -4 {',
            '    margin: 0;',
            '  }',
            '  [data-code=".p-4"] {',
            '    color: red;',
            '  }',
            '  .outer {',
            '    color: blue;',
            '    .inner {',
            '      display: flex',
            '    }',
            '  }',
            '  .same {',
            '    .same {',
            '      opacity: 1;',
            '    }',
            '  }',
            '  .fade {',
            '    /* fade in and settle */',
            '    transition:',
            '      opacity 150ms,',
            '      transform 150ms;',
            '  }',
            '  .spin-box {',
            '    animation: var(--spin-var, fallback 1s);',
            '  }',
            '}',
            ':root {',
            '  --spin-var: spin 1s linear infinite;',
            '}',
            '@keyframes spin {',
            '  to {',
            '    transform: rotate(360deg);',
            '  }',
            '}',
            '@keyframes fallback {',
            '  to {',
            '    opacity: 0;',
            '  }',
            '}',
            '',
        ].join('\n')

        const candidates = [
            'p-4',
            'outer',
            'inner',
            'same',
            'fade',
            'spin-box',
            'missing',
        ]
        const expected = new PrintedSheet(css).rules(candidates)
        const actual = slicePrintedRules(css, candidates)
        assert.deepEqual(actual, expected)

        for (const candidate of candidates) {
            assert.deepEqual(
                slicePrintedRules(css, [candidate]),
                new PrintedSheet(css).rules([candidate])
            )
        }
    })

    test('sliceIsolatedPrintedRules skips attributes, strings, comments, and @keyframes bodies in committedCss', () => {
        const committedCss = [
            '/* .in-comment { color: red; } */',
            '[data-x=".in-attr"] .real-a { color: red; }',
            '.\\70 -4 { padding: 1rem; }',
            '.outer { .nested-b { display: flex; } }',
            '@keyframes spin { .in-keyframes { opacity: 1; } }',
        ].join('\n')
        const classes = collectSelectorClasses(committedCss)
        assert.notEqual(classes, null)
        for (const present of ['real-a', 'p-4', 'outer', 'nested-b']) {
            assert.equal(classes?.has(present), true)
            assert.equal(
                sliceIsolatedPrintedRules(
                    smallSheetFor(present),
                    [present],
                    committedCss
                ),
                null
            )
            assert.equal(
                sliceIsolatedPrintedRules(
                    smallSheetFor(present),
                    [present],
                    committedCss,
                    classes
                ),
                null
            )
        }
        for (const absent of ['in-comment', 'in-attr', 'in-keyframes']) {
            assert.equal(classes?.has(absent), false)
            assert.notEqual(
                sliceIsolatedPrintedRules(
                    smallSheetFor(absent),
                    [absent],
                    committedCss
                ),
                null
            )
            assert.notEqual(
                sliceIsolatedPrintedRules(
                    smallSheetFor(absent),
                    [absent],
                    committedCss,
                    classes
                ),
                null
            )
        }
    })

    describe.each(['4.0.0', '4.3.5'] as const)('on Tailwind %s', (edge) => {
        test('matches PrintedSheet for Prettier @utility fade and 300-class sheets', async () => {
            const entry = [
                '@import "tailwindcss";',
                '@utility fade {',
                '  /* fade in and settle */',
                '  transition:',
                '    opacity 150ms,',
                '    transform 150ms;',
                '}',
            ].join('\n')
            const { ds, compile } = await loadEdgeWithCompiler(edge, entry)
            const list = ds
                .getClassList()
                .map(([name]) => name)
                .filter((name) => !name.includes('['))
                .slice(0, 300)
            const css = (await compile()).build([
                ...list,
                'fade',
                'md:fade',
                'md:p-[3px]',
                'animate-spin',
            ])
            const probes = ['fade', 'md:fade', 'md:p-[3px]', 'animate-spin']
            const expected = new PrintedSheet(css).rules(probes)
            assert.deepEqual(slicePrintedRules(css, probes), expected)
            for (const probe of probes)
                assert.equal(
                    slicePrintedRules(css, [probe])[probe],
                    expected[probe]
                )
        })
    })

    test('matches PrintedSheet on adversarial CSS syntax (strings with braces, escapes, nested @media/@supports, nested &, Prettier rules, missing semicolons)', () => {
        const css = [
            '/*! license */',
            '@layer theme, base, components, utilities;',
            '@layer utilities {',
            '  /* comment before */',
            '  .str-braces {',
            '    content: "{ .p-4; .other }";',
            "    --raw: '{ .str-braces }'",
            '  }',
            '  .\\31 23 {',
            '    order: 1',
            '  }',
            '  @supports (display: grid) {',
            '    @media (width >= 48rem) {',
            '      .md\\:grid-\\[1fr_2fr\\] {',
            '        grid-template-columns: 1fr 2fr;',
            '      }',
            '    }',
            '  }',
            '  .card {',
            '    color: black;',
            '    &.active {',
            '      font-weight: 700;',
            '    }',
            '    /* trailing comment */',
            '  }',
            '  .card,',
            '  .p-\\[3px\\]   >   .x {',
            '    outline: 0 /* inline */',
            '  }',
            '}',
            '',
        ].join('\n')

        const probes = [
            'str-braces',
            '123',
            'md:grid-[1fr_2fr]',
            'card',
            'active',
            'p-[3px]',
            'x',
            'p-4',
        ]
        const expected = new PrintedSheet(css).rules(probes)
        assert.deepEqual(slicePrintedRules(css, probes), expected)
        for (const probe of probes)
            assert.deepEqual(
                slicePrintedRules(css, [probe]),
                new PrintedSheet(css).rules([probe])
            )
    })
})

describe('sliceIsolatedPrintedRules soundness guards', () => {
    const layeredHeader =
        '/*! tailwindcss */\n@layer utilities {\n  .committed {\n    display: block;\n  }\n}\n'

    test('accepts isolated candidates and rejects every non-isolated case', () => {
        const isolatedSheet =
            '/*! tailwindcss */\n@layer utilities {\n  .md\\:p-\\[3px\\] {\n    padding: 3px;\n  }\n}\n'
        const ok = sliceIsolatedPrintedRules(
            isolatedSheet,
            ['md:p-[3px]'],
            layeredHeader
        )
        assert.notEqual(ok, null)
        assert.equal(
            ok?.['md:p-[3px]'],
            new PrintedSheet(isolatedSheet).slice('md:p-[3px]')
        )

        // Committed sheet mentions asked class token (e.g. in-[.p-4]:text-red-500)
        const committedMentionsP4 =
            '/*! tailwindcss */\n@layer utilities {\n  :where(.p-4 *) .in-\\[\\.p-4\\]\\:text-red-500 {\n    color: red;\n  }\n}\n'
        const p4Sheet =
            '/*! tailwindcss */\n@layer utilities {\n  .p-4 {\n    padding: 1rem;\n  }\n}\n'
        assert.equal(
            sliceIsolatedPrintedRules(p4Sheet, ['p-4'], committedMentionsP4),
            null
        )

        // Matched authored rule shares another class token present in committed
        const sharedAuthoredSheet =
            '/*! tailwindcss */\n@layer utilities {\n  .committed, .p-\\[3px\\] > .x {\n    outline: 0;\n  }\n}\n'
        assert.equal(
            sliceIsolatedPrintedRules(
                sharedAuthoredSheet,
                ['p-[3px]'],
                layeredHeader
            ),
            null
        )

        // Animation declaration may resolve var() or @keyframes from committed
        const animSheet =
            '/*! tailwindcss */\n@layer utilities {\n  .animate-spin {\n    animation: spin 1s linear infinite;\n  }\n}\n'
        assert.equal(
            sliceIsolatedPrintedRules(
                animSheet,
                ['animate-spin'],
                layeredHeader
            ),
            null
        )

        // Bare root-level rule (before === '') could gain a leading newline when committed precedes it
        const bareSheet = '.p-4 {\n  padding: 1rem;\n}\n'
        assert.equal(
            sliceIsolatedPrintedRules(bareSheet, ['p-4'], layeredHeader),
            null
        )

        // Rule enclosed in a rule wrapper
        const nestedRuleSheet =
            '/*! tailwindcss */\n@layer utilities {\n  .outer {\n    .inner {\n      display: flex;\n    }\n  }\n}\n'
        assert.equal(
            sliceIsolatedPrintedRules(
                nestedRuleSheet,
                ['inner'],
                layeredHeader
            ),
            null
        )
    })
})

describe('scanner bail-outs match PrintedSheet', () => {
    const committed =
        '/*! tailwindcss */\n@layer utilities {\n  .committed {\n    display: block;\n  }\n}\n'

    test('bails out on unquoted url() tokens and matches PrintedSheet', () => {
        const unquoted = [
            '/*! header */',
            '@layer utilities {',
            '  .bg-svg {',
            '    background-image: url(data:image/svg+xml,foo);',
            '  }',
            '  .bg-upper {',
            '    background-image: URL(assets/icon.png);',
            '  }',
            '  .p-4 {',
            '    padding: 1rem;',
            '  }',
            '}',
            '',
        ].join('\n')
        assert.equal(hasUnquotedUrl(unquoted), true)
        assert.equal(collectSelectorClasses(unquoted), null)
        assert.equal(
            sliceIsolatedPrintedRules(unquoted, ['p-4'], committed),
            null
        )
        assert.equal(
            sliceIsolatedPrintedRules(
                '/*! header */\n@layer utilities {\n  .other {\n    display: block;\n  }\n}\n',
                ['other'],
                unquoted
            ),
            null
        )
        const probes = ['bg-svg', 'bg-upper', 'p-4']
        assert.deepEqual(
            slicePrintedRules(unquoted, probes),
            new PrintedSheet(unquoted).rules(probes)
        )
        for (const probe of probes)
            assert.deepEqual(
                slicePrintedRules(unquoted, [probe]),
                new PrintedSheet(unquoted).rules([probe])
            )

        const quoted = [
            '/*! header */',
            '@layer utilities {',
            '  .bg-quoted {',
            '    background-image: url("data:image/svg+xml,{.fake}");',
            '  }',
            '}',
            '',
        ].join('\n')
        assert.equal(hasUnquotedUrl(quoted), false)
        assert.deepEqual(
            slicePrintedRules(quoted, ['bg-quoted']),
            new PrintedSheet(quoted).rules(['bg-quoted'])
        )
    })

    test('bails out on mixed-case and vendor-prefixed *keyframes at-rules and matches PrintedSheet', () => {
        assert.equal(isKeyframesAtRuleName('keyframes'), true)
        assert.equal(isKeyframesAtRuleName('KEYFRAMES'), true)
        assert.equal(isKeyframesAtRuleName('-webkit-keyframes'), true)
        assert.equal(isKeyframesAtRuleName('-moz-keyframes'), true)
        assert.equal(isKeyframesAtRuleName('-O-KeyFrames'), true)
        assert.equal(isKeyframesAtRuleName('media'), false)

        for (const atRule of [
            '@KEYFRAMES spin',
            '@-webkit-keyframes spin',
            '@-moz-keyframes spin',
            '@-O-KeyFrames spin',
        ]) {
            const css = [
                '/*! header */',
                '@layer utilities {',
                '  .spin-box {',
                '    animation: spin 1s linear infinite;',
                '  }',
                '  .p-4 {',
                '    padding: 1rem;',
                '  }',
                '}',
                `${atRule} {`,
                '  to {',
                '    transform: rotate(360deg);',
                '  }',
                '}',
                '',
            ].join('\n')
            assert.equal(collectSelectorClasses(css), null)
            assert.equal(
                sliceIsolatedPrintedRules(css, ['p-4'], committed),
                null
            )
            assert.equal(
                sliceIsolatedPrintedRules(
                    '/*! header */\n@layer utilities {\n  .other {\n    display: block;\n  }\n}\n',
                    ['other'],
                    css
                ),
                null
            )
            const probes = ['spin-box', 'p-4']
            assert.deepEqual(
                slicePrintedRules(css, probes),
                new PrintedSheet(css).rules(probes)
            )
            for (const probe of probes)
                assert.deepEqual(
                    slicePrintedRules(css, [probe]),
                    new PrintedSheet(css).rules([probe])
                )
        }
    })

    test('bails out on uncovered whitespace and comment layouts around matched nodes and matches PrintedSheet', () => {
        const cases: readonly {
            readonly css: string
            readonly probes: readonly string[]
        }[] = [
            // UTF-8 BOM
            {
                css: '\uFEFF@layer utilities {\n  .p-4 {\n    padding: 1rem;\n  }\n}\n',
                probes: ['p-4'],
            },
            // Zero-whitespace abutment after comment
            {
                css: '/*c*/.p-4 {\n  padding: 1rem;\n}\n',
                probes: ['p-4'],
            },
            // Zero-whitespace abutment after preceding rule
            {
                css: '.a { color: red; }.p-4 { padding: 1rem; }\n',
                probes: ['p-4'],
            },
            // Zero-whitespace abutment before wrapper
            {
                css: '/*c*/@media (width >= 48rem) {\n  .p-4 {\n    padding: 1rem;\n  }\n}\n',
                probes: ['p-4'],
            },
            // Comment inside at-rule wrapper header
            {
                css: '/*! header */\n@media /* note */ (width >= 48rem) {\n  .p-4 {\n    padding: 1rem;\n  }\n}\n',
                probes: ['p-4'],
            },
            // Comment inside semicolon-less declaration right before closing brace
            {
                css: '/*! header */\n.outer {\n  .inner {\n    display: flex;\n  }\n  color: red /* tail */ }\n',
                probes: ['outer', 'inner'],
            },
        ]

        for (const { css, probes } of cases) {
            assert.equal(
                sliceIsolatedPrintedRules(css, probes, committed),
                null
            )
            assert.deepEqual(
                slicePrintedRules(css, probes),
                new PrintedSheet(css).rules(probes)
            )
            for (const probe of probes)
                assert.deepEqual(
                    slicePrintedRules(css, [probe]),
                    new PrintedSheet(css).rules([probe])
                )
        }
    })
})
