import assert from 'node:assert/strict'
import { parse } from 'postcss'
import { test } from 'vitest'
import { candidateRulesFromCss } from './candidate_rules.ts'

// The printed slice retains matching rules
// in arbitrary wrappers and complete nested bodies, without a directive list.
test('retains matching printed rules in authored wrappers and nested bodies', () => {
    const css = [
        '@layer utilities { .p-4 { padding: 1rem; animation: wave 1s; } .p-40 { color: blue; } }',
        '@variant hover { .p-4 { color: red; } }',
        '@media (hover: hover) { .p-4 { color: red; } }',
        '@supports (display: grid) { .p-4 { display: grid; } }',
        '@container (width > 10px) { .p-4 { color: red; } }',
        '@starting-style { .p-4 { opacity: 0; } }',
        '@layer components { .p-4 { & > * { margin: 0; } } }',
        '.parent { color: blue; .p-4 { margin: 1rem; } }',
        '@font-face { font-family: a; src: url(a); }',
        '@property --a { syntax: "*"; inherits: false; }',
        '@keyframes wave { to { opacity: 0; } }',
        '@keyframes unused { to { opacity: 1; } }',
    ].join('\n')
    // The keyframes come from the printed declaration `animation: wave 1s`, not from a supplied name list.
    const result = candidateRulesFromCss(css, ['p-4'])['p-4']
    assert.ok(result)
    const root = parse(result)
    assert.deepEqual(
        root.nodes.map((node) =>
            node.type === 'atrule' ? node.name : node.type
        ),
        [
            'layer',
            'variant',
            'media',
            'supports',
            'container',
            'starting-style',
            'layer',
            'rule',
            'keyframes',
        ]
    )
    assert.match(result, /@layer utilities/u)
    assert.match(result, /@layer components/u)
    assert.match(result, /& > \*/u)
    assert.match(result, /\.parent\s*\{\s*\.p-4\s*\{ margin: 1rem;/u)
    assert.match(result, /@keyframes wave/u)
    assert.doesNotMatch(
        result,
        /\.p-40|color: blue|@font-face|@property|@keyframes unused/u
    )
})
