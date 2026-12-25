// Unit tests of the AST flattening: paths, registrations, dropped declarations, and loud failure on unknown nodes.
import { describe, expect, test } from 'vitest'
import {
    type CssNode,
    classSelector,
    cssEscape,
    flattenClassAst,
    IncompleteEvidenceError,
} from './class_ast.ts'
import { parseCss } from './css_tree.ts'
import { cssClassFacts, declarationList, entryFacts } from './facts.ts'

const decl = (property: string, value: string | null): CssNode => ({
    kind: 'declaration',
    property,
    value,
    important: false,
})

describe('flattenClassAst', () => {
    test('keeps document order, nests paths, and records @property once', () => {
        const property: CssNode = {
            kind: 'at-rule',
            name: '@property',
            params: '--tw-x',
            nodes: [
                decl('syntax', '"*"'),
                decl('inherits', 'false'),
                decl('initial-value', '0'),
            ],
        }
        const flat = flattenClassAst(
            [
                {
                    kind: 'rule',
                    selector: '.a',
                    nodes: [
                        { kind: 'at-root', nodes: [property, property] },
                        decl('--tw-sort', 'x'),
                        decl('width', '1px'),
                        {
                            kind: 'at-rule',
                            name: '@media',
                            params: '(hover: hover)',
                            nodes: [decl('color', 'red')],
                        },
                        {
                            kind: 'context',
                            nodes: [
                                {
                                    kind: 'rule',
                                    selector: '&::placeholder',
                                    nodes: [decl('color', 'blue')],
                                },
                            ],
                        },
                        decl('letter-spacing', null),
                        { kind: 'comment' },
                    ],
                },
            ],
            '.a',
            'a'
        )
        expect(flat.dropped).toBe(2)
        expect(flat.properties).toEqual([
            {
                name: '--tw-x',
                syntax: '"*"',
                inherits: 'false',
                initialValue: '0',
            },
        ])
        expect(flat.entries).toEqual([
            {
                top: 'rule',
                topSelector: null,
                declarations: [
                    {
                        property: 'width',
                        value: '1px',
                        important: false,
                        path: [],
                    },
                    {
                        property: 'color',
                        value: 'red',
                        important: false,
                        path: ['@media (hover: hover)'],
                    },
                    {
                        property: 'color',
                        value: 'blue',
                        important: false,
                        path: ['&::placeholder'],
                    },
                ],
            },
        ])
    })

    test('an unknown node kind, or a non-@property at-root child, fails the capture', () => {
        expect(() =>
            flattenClassAst(
                [
                    {
                        kind: 'rule',
                        selector: '.a',
                        nodes: [{ kind: 'mystery' }],
                    },
                ],
                '.a',
                'a'
            )
        ).toThrow(IncompleteEvidenceError)
        expect(() =>
            flattenClassAst(
                [
                    {
                        kind: 'rule',
                        selector: '.a',
                        nodes: [
                            {
                                kind: 'at-root',
                                nodes: [{ kind: 'rule', selector: 'b' }],
                            },
                        ],
                    },
                ],
                '.a',
                'a'
            )
        ).toThrow(IncompleteEvidenceError)
    })

    test('escapes class names as Tailwind does', () => {
        expect(classSelector('[--card-gap:12px]')).toBe(
            '.\\[--card-gap\\:12px\\]'
        )
        expect(cssEscape('w-1/2')).toBe('w-1\\/2')
        expect(cssEscape('2xl')).toBe('\\32 xl')
    })
})

describe('CSS facts', () => {
    test('a nested and a flattened print of the same class give the same facts', () => {
        const nested =
            '.space-x-4 {\n  :where(& > :not(:last-child)) {\n    --tw-r: 0;\n    margin-inline-start: calc(1rem * var(--tw-r));\n  }\n}\n'
        const flattened =
            ':where(.space-x-4 > :not(:last-child)) {\n  --tw-r: 0;\n  margin-inline-start: calc(1rem * var(--tw-r));\n}\n'
        const a = cssClassFacts('space-x-4', nested)
        const b = cssClassFacts('space-x-4', flattened)
        expect(a.facts).toEqual(b.facts)
        expect(a.facts.targets).toEqual([
            {
                target: ':where(& > :not(:last-child))',
                properties: ['margin-inline-start'],
                writes: ['--tw-r'],
                reads: ['--tw-r'],
                conditions: [''],
                important: [],
            },
        ])
    })

    test('a class that sets a different property is a mismatch (negative control)', () => {
        const flat = flattenClassAst(
            [
                {
                    kind: 'rule',
                    selector: '.p-4',
                    nodes: [decl('padding', '1rem')],
                },
            ],
            '.p-4',
            'p-4'
        )
        const fromCss = cssClassFacts('p-4', '.p-4 {\n  margin: 1rem;\n}\n')
        expect(entryFacts(flat.entries, [])).not.toEqual(fromCss.facts)
        expect(declarationList(flat.entries)).not.toEqual(
            declarationList(fromCss.entries)
        )
    })

    test('values keep their whitespace and !important is split off', () => {
        expect(
            parseCss('.a {\n  --tw-blur:  ;\n  color: red !important;\n}\n')
        ).toEqual([
            {
                kind: 'rule',
                selector: '.a',
                nodes: [
                    {
                        kind: 'declaration',
                        property: '--tw-blur',
                        value: ' ',
                        important: false,
                    },
                    {
                        kind: 'declaration',
                        property: 'color',
                        value: 'red',
                        important: true,
                    },
                ],
            },
        ])
    })
})
