import { describe, expect, test } from 'vitest'
import {
    OxcSourceParser,
    ScopeTracker,
    SourceText,
    type IdentifierOccurrence,
} from '../index.ts'

function bind(text: string, fileName = '/fixture.tsx') {
    const parsed = new OxcSourceParser().parse(fileName, new SourceText(text))
    if (!parsed.ok)
        throw new Error(parsed.issues.map((issue) => issue.message).join('; '))
    const tracker = ScopeTracker.of(parsed.program, text)
    /** The occurrences of `name`, in source order. */
    const all = (name: string): IdentifierOccurrence[] =>
        tracker.occurrences().filter((occurrence) => occurrence.name === name)
    const at = (name: string, index: number): IdentifierOccurrence => {
        const found = all(name)[index]
        if (!found) throw new Error(`no occurrence ${index} of ${name}`)
        return found
    }
    const module = (occurrence: IdentifierOccurrence) =>
        tracker.isModuleBinding(occurrence.node)
    const bound = (occurrence: IdentifierOccurrence) =>
        tracker.hasBinding(occurrence.node)
    return { tracker, all, at, module, bound }
}

const PREFIX =
    'import { tx } from "@tailwind-x/core";\nexport const a = tx.style({ display: "flex" });\n'

describe('ScopeTracker: the three binding questions', () => {
    // A local `a` never names the module's `a`.
    test.each([
        [
            'block local',
            'export function ordinary() { const a = 42; return a; }',
        ],
        ['parameter', 'export function ordinary(a = 42) { return a; }'],
        [
            'function var',
            'export function ordinary() { if (true) { var a = 42; } return a; }',
        ],
        [
            'destructuring',
            'export function ordinary() { const { a } = { a: 42 }; return { a }; }',
        ],
        [
            'catch binding',
            'export function ordinary() { try { throw 42; } catch (a) { return a; } }',
        ],
        [
            'loop binding',
            'export function ordinary() { for (const a of [42]) { return a; } }',
        ],
        ['arrow parameter', 'export const ordinary = (a = 42) => a;'],
        [
            'type namespace',
            'export type b = { value: number }; export function ordinary(a: b) { return a.value; }',
        ],
    ])('%s: shadows are not module bindings', (_, body) => {
        const { all, module, bound, at } = bind(PREFIX + body)
        expect(module(at('a', 0))).toBe(true)
        expect(module(at('tx', 1))).toBe(true)
        const locals = all('a')
            .slice(1)
            .filter((occurrence) => occurrence.role !== 'non-lexical')
        expect(locals.length).toBeGreaterThan(1)
        for (const local of locals) {
            expect(module(local), `${body} @${local.start}`).toBe(false)
            expect(bound(local)).toBe(true)
            expect(local.symbol).toBe(locals[0]!.symbol)
        }
        expect(locals[0]!.symbol).not.toBe(at('a', 0).symbol)
    })

    test('shadowed facade and contract receivers are ordinary parameters', () => {
        const { at, module } = bind(
            PREFIX +
                'const contract = tx.defineStyleContract("audit", { families: ["display"] });\n' +
                'export function ordinary(tx, contract) { return [tx.style(), tx["raw"], tx.css.value, contract.style()]; }'
        )
        expect(module(at('contract', 0))).toBe(true)
        expect(module(at('tx', 2))).toBe(true)
        for (const index of [3, 4, 5, 6])
            expect(module(at('tx', index)), `tx ${index}`).toBe(false)
        expect(module(at('contract', 1))).toBe(false)
        expect(module(at('contract', 2))).toBe(false)
    })

    test('an import alias and shorthand values keep their identity', () => {
        const { at, module, all } = bind(
            [
                'import { tx as styling } from "@tailwind-x/core";',
                'const display = "flex";',
                'export const a = styling.style({ display });',
                'export function ordinary(display) { return { display }; }',
            ].join('\n')
        )
        expect(at('tx', 0).role).toBe('non-lexical')
        expect(module(at('styling', 1))).toBe(true)
        expect(at('styling', 1).symbol).toBe(at('styling', 0).symbol)
        const displays = all('display')
        expect(displays.map((occurrence) => occurrence.role)).toEqual([
            'binding',
            'reference',
            'binding',
            'reference',
        ])
        expect(displays.map(module)).toEqual([true, true, false, false])
    })

    // Every module-scope declaration form.
    test('every module-scope declaration form is a module binding; type-only imports and locals are not', () => {
        const { at, all, module, bound } = bind(
            [
                'import defaultValue, { value as named, type TypeOnly } from "pkg";',
                'import * as namespaceValue from "pkg2";',
                'import type onlyType from "pkg3";',
                'import legacy = require("legacy");',
                'const simple = 1, { nested, deep: { leaf } } = { nested: 2, deep: { leaf: 3 } };',
                'const [first, , third] = [1, 2, 3];',
                'function fn() {}',
                'class Klass {}',
                'enum Choice { A }',
                'namespace Space { export const value = 1 }',
                'declare const ambient: number;',
                'export default function main() {}',
                'const shorthand = { simple };',
                'function local(parameter: number) { const inner = parameter; return inner; }',
                'let use: TypeOnly | onlyType = [defaultValue, named, namespaceValue, legacy, nested, leaf, first, third, fn, Klass, Choice, Space, ambient, main] as never;',
            ].join('\n'),
            '/fixture.ts'
        )
        for (const name of [
            'defaultValue',
            'named',
            'namespaceValue',
            'legacy',
            'simple',
            'nested',
            'leaf',
            'first',
            'third',
            'fn',
            'Klass',
            'Choice',
            'Space',
            'ambient',
            'main',
        ]) {
            const declaration = at(name, 0)
            expect(declaration.role, `${name}`).toBe('binding')
            expect(bound(declaration), `${name}`).toBe(true)
            expect(module(declaration), `${name}`).toBe(true)
            const reference = all(name).at(-1)!
            expect(reference.symbol, `${name}`).toBe(declaration.symbol)
            expect(module(reference), `${name}`).toBe(true)
        }
        for (const name of ['TypeOnly', 'onlyType']) {
            expect(bound(at(name, 1)), `${name}`).toBe(true)
            expect(module(at(name, 1)), `${name}`).toBe(false)
        }
        expect(module(at('parameter', 1))).toBe(false)
        expect(module(at('inner', 1))).toBe(false)
        expect(bound(at('parameter', 1))).toBe(true)
        expect(module(at('A', 0))).toBe(false)
        expect(module(at('value', 1))).toBe(false)
    })

    test('hoisting: a reference before a declaration resolves; block functions are block-scoped', () => {
        const { at, module } = bind(
            [
                'export const early = () => later + hoisted();',
                'const later = 1;',
                'function hoisted() { return 1 }',
                'function outer() { if (true) { function inner() {} } return inner; }',
            ].join('\n')
        )
        expect(at('later', 0).symbol).toBe(at('later', 1).symbol)
        expect(module(at('later', 0))).toBe(true)
        expect(module(at('hoisted', 0))).toBe(true)
        expect(at('inner', 1).symbol).toBeUndefined()
    })

    test('function and class expression names are visible inside only; a parameter shadows them', () => {
        const { at } = bind(
            [
                'const f = function self(n) { return self(n) };',
                'const g = function self2(self2) { return self2 };',
                'const C = class Named { m() { return Named } };',
                'export const out = typeof self;',
            ].join('\n')
        )
        expect(at('self', 1).symbol).toBe(at('self', 0).symbol)
        expect(at('self', 2).symbol).toBeUndefined()
        expect(at('self2', 2).symbol).toBe(at('self2', 1).symbol)
        expect(at('self2', 2).symbol).not.toBe(at('self2', 0).symbol)
        expect(at('Named', 1).symbol).toBe(at('Named', 0).symbol)
    })

    test('unbound globals have no binding', () => {
        const { at, bound, module } = bind(
            'export const v = [console, window, undefined, globalThis, arguments0];'
        )
        for (const name of [
            'console',
            'window',
            'undefined',
            'globalThis',
            'arguments0',
        ]) {
            expect(bound(at(name, 0)), `${name}`).toBe(false)
            expect(module(at(name, 0)), `${name}`).toBe(false)
        }
    })

    test('types and values live in separate meanings', () => {
        const { at } = bind(
            [
                'type a = { value: number };',
                'const x = 1;',
                'type T = typeof x;',
                'export function ordinary(a: a) { return a.value; }',
                'type U<V> = V extends Array<infer E> ? E : never;',
            ].join('\n'),
            '/fixture.ts'
        )
        expect(at('a', 2).symbol).toBe(at('a', 0).symbol)
        expect(at('a', 3).symbol).toBe(at('a', 1).symbol)
        expect(at('x', 1).symbol).toBe(at('x', 0).symbol)
        expect(at('E', 1).symbol).toBe(at('E', 0).symbol)
        expect(at('V', 1).symbol).toBe(at('V', 0).symbol)
    })

    test('enum members, namespace members and declare global resolve', () => {
        const { at, module, bound } = bind(
            [
                'enum E { A = 1, B = A }',
                'namespace N { export const v = 1; const w = v; }',
                'declare global { var __tx: number }',
                'export const g = __tx;',
            ].join('\n'),
            '/fixture.ts'
        )
        expect(at('A', 1).symbol).toBe(at('A', 0).symbol)
        expect(at('v', 1).symbol).toBe(at('v', 0).symbol)
        expect(bound(at('__tx', 1))).toBe(true)
        expect(module(at('__tx', 1))).toBe(false)
    })

    test('JSX: a component tag and a member tag root are references; an intrinsic tag is not', () => {
        const { at, module } = bind(
            [
                'import { Card, ui } from "./ui";',
                'export const v = <Card><ui.Button /><div /></Card>;',
            ].join('\n')
        )
        expect(module(at('Card', 1))).toBe(true)
        expect(module(at('Card', 2))).toBe(true)
        expect(module(at('ui', 1))).toBe(true)
        expect(at('Button', 0).role).toBe('non-lexical')
        expect(at('div', 0).role).toBe('non-lexical')
    })

    test('exports: a local export names the binding; a re-export names nothing here', () => {
        const { at, module } = bind(
            [
                'const a = 1;',
                'export { a, a as b };',
                'export { c } from "./c";',
                'export * as d from "./d";',
            ].join('\n')
        )
        expect(module(at('a', 1))).toBe(true)
        expect(module(at('a', 2))).toBe(true)
        expect(at('b', 0).role).toBe('non-lexical')
        expect(at('c', 0).role).toBe('non-lexical')
        expect(at('d', 0).role).toBe('non-lexical')
    })

    test('assignment destructuring names references; property names and labels are not lexical', () => {
        const { at } = bind(
            'let a = 0;\nconst o = { a: 1 };\n({ a } = o);\nout: for (;;) { break out; }\no.a;'
        )
        expect(at('a', 2).role).toBe('reference')
        expect(at('a', 2).symbol).toBe(at('a', 0).symbol)
        expect(at('a', 1).role).toBe('non-lexical')
        expect(at('a', 3).role).toBe('non-lexical')
        expect(at('out', 0).role).toBe('non-lexical')
    })
})
