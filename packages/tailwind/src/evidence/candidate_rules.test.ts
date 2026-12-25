import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { candidateRulesFromCss } from './candidate_rules.ts'

const CSS = [
    '@layer properties { * { --tw-border-style: solid; } }',
    '@theme { --spacing: 0.25rem; }',
    '@layer theme, base, components, utilities;',
    '@layer theme { :root { --color-red: red; } }',
    '@layer utilities {',
    '  .p-9 { padding: 2.25rem; }',
    '  .p-90 { padding: 22.5rem; }',
    '  .bg-red-500\\/50 {',
    '    background-color: color-mix(in srgb, oklch(63.7% 0.237 25.331) 50%, transparent);',
    '    @supports (color: color-mix(in lab, red, red)) {',
    '      background-color: color-mix(in oklab, var(--color-red-500) 50%, transparent);',
    '    }',
    '  }',
    '  .custom-nested { color: red; & > * { margin: 0; } }',
    '  .animate-spin { animation: spin 1s linear infinite; }',
    '}',
    '@media (hover: hover) {',
    '  @layer utilities {',
    '    .hover\\:p-9:hover { padding: 2.25rem; }',
    '    .hover\\:p-90:hover { padding: 22.5rem; }',
    '  }',
    '}',
    '@property --tw-border-style { syntax: "*"; inherits: false; }',
    '@keyframes spin { to { rotate: 360deg; } }',
].join('\n')

function rules(candidate: string, css = CSS): string | null {
    return candidateRulesFromCss(css, [candidate])[candidate] ?? null
}

describe('candidate rules retain Tailwind serialization', () => {
    // Retain the matching layer wrapper, not shared unrelated output.
    test('isolates a candidate from shared and neighboring utility output', () => {
        const css = rules('p-9')
        assert.ok(css)
        assert.match(css, /\.p-9\s*\{/u)
        assert.doesNotMatch(css, /\.p-90/u)
        assert.match(css, /@layer utilities/u)
        assert.doesNotMatch(
            css,
            /@layer properties|@layer theme|@property|@theme/u
        )
    })

    test('keeps variant wrappers while isolating candidates that share a wrapper', () => {
        const css = rules('hover:p-9')
        assert.ok(css)
        assert.match(css, /@media \(hover: hover\)/u)
        assert.match(css, /\.hover\\:p-9:hover/u)
        assert.doesNotMatch(css, /hover\\:p-90/u)
        assert.doesNotMatch(css, /\.p-9\s*\{/u)
    })

    test('keeps nested fallback and supports output exactly as emitted', () => {
        const css = rules('bg-red-500/50')
        assert.ok(css)
        assert.match(css, /color-mix\(in srgb/u)
        assert.match(css, /@supports \(color: color-mix\(in lab, red, red\)\)/u)
        assert.match(css, /color-mix\(in oklab/u)
    })

    test('keeps nested selectors and candidate-owned keyframes', () => {
        const nested = rules('custom-nested')
        assert.ok(nested)
        assert.match(nested, /& > \*/u)

        const animation = rules('animate-spin')
        assert.ok(animation)
        assert.match(animation, /\.animate-spin/u)
        assert.match(animation, /@keyframes spin/u)
    })

    // Keyframes ride with the class: attribution is plain CSS
    // semantics, an identifier in a printed declaration value after `var()` resolution through printed properties.
    test('attributes keyframes through var() chains, nested at-rules and authored values', () => {
        const css = [
            ':root { --animate-spin: spin 1s linear infinite; --animate-alias: var(--animate-spin); }',
            '.animate-spin { animation: var(--animate-alias); }',
            '@layer utilities { .nested { @media (hover: hover) { animation: var(--animate-spin); } } }',
            '.fallback { animation: var(--missing, ping 1s); }',
            '.plain { color: red; }',
            '@keyframes spin { to { rotate: 360deg; } }',
            '@keyframes ping { to { opacity: 0; } }',
            '@keyframes unrelated { to { opacity: 1; } }',
        ].join('\n')
        assert.match(rules('animate-spin', css) ?? '', /@keyframes spin/u)
        assert.match(rules('nested', css) ?? '', /@keyframes spin/u)
        assert.match(rules('fallback', css) ?? '', /@keyframes ping/u)
        for (const name of ['animate-spin', 'nested', 'fallback', 'plain'])
            assert.doesNotMatch(rules(name, css) ?? '', /@keyframes unrelated/u)
        assert.doesNotMatch(rules('plain', css) ?? '', /@keyframes/u)
    })

    // A keyframes name is compared by CSS token value, so a quoted name and an identifier are the same name.
    test('attributes quoted keyframes names through var() and quoted prelude names', () => {
        const css = [
            ':root { --start: var(--end); --end: "wave"; --plain: wave; --other: "other wave"; }',
            '.quoted { animation-name: var(--start); }',
            '.plain-to-quoted { animation-name: var(--plain); }',
            '.fallback { animation-name: var(--missing, "wave"); }',
            '.spaced { animation-name: var(--other); }',
            '.bare { animation-name: wave; }',
            '@keyframes "wave" { to { opacity: 0.25; } }',
            '@keyframes "other wave" { to { opacity: 0.5; } }',
            '@keyframes unrelated { to { opacity: 1; } }',
        ].join('\n')
        for (const name of ['quoted', 'plain-to-quoted', 'fallback', 'bare']) {
            assert.match(rules(name, css) ?? '', /@keyframes "wave"/u, name)
            assert.doesNotMatch(
                rules(name, css) ?? '',
                /other wave|unrelated/u,
                name
            )
        }
        assert.match(rules('spaced', css) ?? '', /@keyframes "other wave"/u)
        const identifierPrelude = [
            ':root { --name: "wave"; }',
            '.quoted { animation-name: var(--name); }',
            '@keyframes wave { to { opacity: 0.25; } }',
        ].join('\n')
        assert.match(
            rules('quoted', identifierPrelude) ?? '',
            /@keyframes wave/u
        )
    })

    // Keyframes come only from a candidate's own `animation` and
    // `animation-name` declarations; a `content` string or any other value never attaches keyframes.
    test('attaches keyframes only through animation and animation-name declarations', () => {
        const css = [
            ':root { --animate-loading: loading 1s ease-in-out infinite; --name: spin; --tw-content: "loading"; }',
            ".label { content: var(--tw-content); --tw-content: 'loading'; --other: loading; font-family: loading; }",
            '.shorthand { animation: var(--animate-loading); }',
            '.direct { animation-name: var(--name); animation-duration: 1s; }',
            '.listed { animation: spin 1s linear, ping 2s infinite; }',
            '@keyframes loading { 50% { opacity: 0.4; } }',
            '@keyframes spin { to { rotate: 360deg; } }',
            '@keyframes ping { to { opacity: 0; } }',
        ].join('\n')
        const label = rules('label', css) ?? ''
        assert.match(label, /content:/u)
        assert.doesNotMatch(label, /@keyframes/u)
        assert.match(rules('shorthand', css) ?? '', /@keyframes loading/u)
        assert.doesNotMatch(
            rules('shorthand', css) ?? '',
            /@keyframes (spin|ping)/u
        )
        const direct = rules('direct', css) ?? ''
        assert.match(direct, /@keyframes spin/u)
        assert.doesNotMatch(direct, /@keyframes (loading|ping)/u)
        const listed = rules('listed', css) ?? ''
        assert.match(listed, /@keyframes spin/u)
        assert.match(listed, /@keyframes ping/u)
        assert.doesNotMatch(listed, /@keyframes loading/u)
    })

    // The shorthand's timing keyword is not a name, so an authored `@keyframes linear` stays with its own utility.
    test('does not take a timing keyword of the shorthand for a keyframes name', () => {
        const css = [
            ':root { --animate-spin: spin 1s linear infinite; }',
            '.spin { animation: var(--animate-spin); }',
            '.progress { animation-name: linear; animation-duration: 1s; }',
            '@keyframes spin { to { rotate: 360deg; } }',
            '@keyframes linear { to { transform: scaleX(1); } }',
        ].join('\n')
        const spin = rules('spin', css) ?? ''
        assert.match(spin, /@keyframes spin/u)
        assert.doesNotMatch(spin, /@keyframes linear/u)
        const progress = rules('progress', css) ?? ''
        assert.match(progress, /@keyframes linear/u)
        assert.doesNotMatch(progress, /@keyframes spin/u)
    })

    test('returns null when Tailwind emits no candidate CSS', () => {
        assert.equal(rules('p-banana'), null)
    })

    // Retain every printed matching rule, not just utility declarations.
    test('slices root and layered utilities together with matching authored rules', () => {
        const css = [
            '.p-4 { padding: 1rem; }',
            '@layer utilities { .custom-layered { color: red; } }',
            '@layer utilities { .p-9 { padding: 2.25rem; } }',
            '.p-9 { color: red; }',
        ].join('\n')
        const result = candidateRulesFromCss(css, ['p-4', 'p-9'])

        const rootUtility = result['p-4']
        assert.ok(rootUtility)
        assert.match(rootUtility, /\.p-4\s*\{/u)
        assert.match(rootUtility, /padding:\s*1rem/u)
        assert.doesNotMatch(rootUtility, /custom-layered|color:\s*red/u)

        const layeredUtility = result['p-9']
        assert.ok(layeredUtility)
        assert.match(layeredUtility, /\.p-9\s*\{/u)
        assert.match(layeredUtility, /padding:\s*2\.25rem/u)
        assert.match(layeredUtility, /color:\s*red/u)
        assert.match(layeredUtility, /@layer utilities/u)
        assert.doesNotMatch(layeredUtility, /custom-layered|\.p-4/u)
    })

    test('records prototype-named candidates as own data properties', () => {
        const result = candidateRulesFromCss('.p-4 { padding: 1rem; }', [
            '__proto__',
            'constructor',
            'toString',
            'hasOwnProperty',
            'p-4',
        ])
        assert.equal(Object.getPrototypeOf(result), Object.prototype)
        for (const name of [
            '__proto__',
            'constructor',
            'toString',
            'hasOwnProperty',
        ]) {
            assert.equal(Object.hasOwn(result, name), true)
            assert.equal(result[name], null)
        }
        assert.match(result['p-4'] ?? '', /\.p-4\s*\{/u)
    })
})
