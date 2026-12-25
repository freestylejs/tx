/**
 * Use sites: `tx.props`, `tx.className` and `tx.compose` anywhere in the module, their values (static references and
 * the runtime choices between them), and the module's imports, exports and bindings.
 */
import { describe, expect, test } from 'vitest'
import type { ValueNode } from '../module_analysis.ts'
import { analyze, callOf, FACADE, problems, slice } from './support.ts'

/** A value without its ranges, for comparison. */
function shape(value: ValueNode): unknown {
    switch (value.kind) {
        case 'call':
            return { call: value.call }
        case 'local':
            return { local: value.name }
        case 'import':
            return { import: value.import, name: value.name }
        case 'member':
            return { member: value.name, of: shape(value.object) }
        case 'when':
            return {
                when:
                    value.value.kind === 'empty' ? 'empty' : shape(value.value),
            }
        case 'either':
            return { either: [shape(value.whenTrue), shape(value.whenFalse)] }
        case 'fallback':
            return { fallback: [shape(value.value), shape(value.otherwise)] }
        case 'list':
            return { list: value.elements.map(shape) }
        default:
            return value.kind
    }
}

const HEADER = `${FACADE}import base, { primary as main, type Unused } from './base'
import * as theme from './theme'
const styles = tx.create({ a: { padding: 'p-1' }, b: { margin: 'm-1' } })
const solo = tx.style({ color: 'text-black' })
`

describe('values at a use site', () => {
    test('static references: call, local, member, import, namespace member', () => {
        const text = `${HEADER}export function C(on: boolean) {
    return <div {...tx.props(solo, styles.a, styles['b'], base, main, theme.card, theme)} />
}
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([])
        const call = callOf(analysis, 2, 'props')
        expect(call.declaration).toBeNull()
        expect(call.args.map(shape)).toEqual([
            { local: 'solo' },
            { member: 'a', of: { local: 'styles' } },
            { member: 'b', of: { local: 'styles' } },
            { import: 0, name: 'default' },
            { import: 0, name: 'primary' },
            { member: 'card', of: { import: 1, name: '*' } },
            { import: 1, name: '*' },
        ])
        expect(call.args.map((arg) => slice(text, arg.range))).toEqual([
            'solo',
            'styles.a',
            "styles['b']",
            'base',
            'main',
            'theme.card',
            'theme',
        ])
    })

    test('runtime choices: &&, ?:, ? : null, (c && a) || b, and empty values', () => {
        const text = `${HEADER}export const C = ({ on, off }: { on: boolean; off: boolean }) => (
    <p className={tx.className(on && solo, on ? styles.a : styles.b, off ? solo : null, (on && styles.a) || styles.b, false, null, undefined)} />
)
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([])
        const call = callOf(analysis, 2, 'className')
        expect(call.args.map(shape)).toEqual([
            { when: { local: 'solo' } },
            {
                either: [
                    { member: 'a', of: { local: 'styles' } },
                    { member: 'b', of: { local: 'styles' } },
                ],
            },
            { when: { local: 'solo' } },
            {
                fallback: [
                    { member: 'a', of: { local: 'styles' } },
                    { member: 'b', of: { local: 'styles' } },
                ],
            },
            'empty',
            'empty',
            'empty',
        ])
        const tests = call.args.flatMap((arg) =>
            arg.kind === 'when' ||
            arg.kind === 'either' ||
            arg.kind === 'fallback'
                ? [slice(text, arg.test)]
                : []
        )
        expect(tests).toEqual(['on', 'on', 'off', 'on'])
    })

    test('anything else is dynamic, kept as source text', () => {
        const text = `${HEADER}let late = solo
export function C(props: { style: unknown }, on: boolean) {
    const local = solo
    return tx.props(props.style, local, late, pick(on), on || solo, styles?.a, styles[on ? 'a' : 'b'], 'p-4')
}
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([])
        const call = callOf(analysis, 2, 'props')
        expect(call.args.map((arg) => arg.kind)).toEqual(
            Array.from({ length: 8 }, () => 'dynamic')
        )
        expect(slice(text, call.args[3]!.range)).toBe('pick(on)')
    })

    test('arrays are lists: nested lists recurse; a spread, a hole or a runtime element is a dynamic element', () => {
        const text = `${HEADER}export const C = (on: boolean, more: never[]) =>
    tx.props([solo, on && styles.a], [[styles.b], ...more, , pick(on)], [])
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([])
        const call = callOf(analysis, 2, 'props')
        expect(call.args.map(shape)).toEqual([
            {
                list: [
                    { local: 'solo' },
                    { when: { member: 'a', of: { local: 'styles' } } },
                ],
            },
            {
                list: [
                    { list: [{ member: 'b', of: { local: 'styles' } }] },
                    'dynamic',
                    'dynamic',
                    'dynamic',
                ],
            },
            { list: [] },
        ])
        const second = call.args[1]!
        const elements = second.kind === 'list' ? second.elements : []
        expect(elements.map((element) => slice(text, element.range))).toEqual([
            '[styles.b]',
            '...more',
            '',
            'pick(on)',
        ])
    })

    test('a sheet or an output inside a list is still rejected', () => {
        const analysis = analyze(
            `${HEADER}export const f = () => tx.props([styles, tx.className(solo)])\n`
        )
        expect(
            analysis.diagnostics.map((diagnostic) => diagnostic.code)
        ).toEqual(['TX1504', 'TX1001'])
    })

    test('a shadowed undefined is not empty', () => {
        const analysis = analyze(
            `${HEADER}export const f = (undefined: unknown) => tx.props(undefined)\n`
        )
        expect(
            callOf(analysis, 2, 'props').args.map((arg) => arg.kind)
        ).toEqual(['dynamic'])
    })

    test('a nested tx.compose is referenced by its id; ids follow source order', () => {
        const text = `${HEADER}export const merged = tx.compose(solo, styles.a)
export const Out = () => tx.className(tx.compose(merged, styles.b), merged)
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([])
        expect(
            analysis.calls.map((call) => [
                call.id,
                call.method,
                call.declaration,
            ])
        ).toEqual([
            [0, 'create', 'styles'],
            [1, 'style', 'solo'],
            [2, 'compose', 'merged'],
            [3, 'className', null],
            [4, 'compose', null],
        ])
        expect(callOf(analysis, 3, 'className').args.map(shape)).toEqual([
            { call: 4 },
            { local: 'merged' },
        ])
        expect(
            analysis.owned.map((range) => slice(text, range).split('(')[0])
        ).toEqual(['tx.create', 'tx.style', 'tx.compose', 'tx.className'])
    })
})

describe('module records', () => {
    test('value and side-effect imports with their form; the facade and type-only imports are not records', () => {
        const analysis = analyze(`${HEADER}import './side-effect.css'
import type { T } from './types'
import { type U } from './types2'
export const Out = () => tx.props(solo)
`)
        expect(
            analysis.imports.map(({ form, specifier, names, namespace }) => ({
                form,
                specifier,
                names,
                namespace,
            }))
        ).toEqual([
            {
                form: 'static',
                specifier: './base',
                names: [
                    { imported: 'default', local: 'base' },
                    { imported: 'primary', local: 'main' },
                ],
                namespace: null,
            },
            {
                form: 'static',
                specifier: './theme',
                names: [],
                namespace: 'theme',
            },
            {
                form: 'side-effect',
                specifier: './side-effect.css',
                names: [],
                namespace: null,
            },
        ])
        expect(analysis.opaqueImports).toBe(false)
    })

    test('literal import(), require() and import = require() are records; a computed specifier is opaque', () => {
        const analysis = analyze(`${HEADER}import ui = require('@acme/ui')
export const lazy = () => import('./lazy')
export const tpl = () => import(\`./tpl\`)
export const cjs = () => require('@acme/icons')
export const any = (name: string) => import(name)
`)
        expect(
            analysis.imports
                .slice(2)
                .map(({ form, specifier, namespace }) => [
                    form,
                    specifier,
                    namespace,
                ])
        ).toEqual([
            ['require', '@acme/ui', 'ui'],
            ['dynamic', './lazy', null],
            ['dynamic', './tpl', null],
            ['require', '@acme/icons', null],
        ])
        expect(analysis.opaqueImports).toBe(true)
    })

    test('bindings: every module const whose value is static, aliases and choices included', () => {
        const analysis = analyze(`${HEADER}const alias = styles.a
const pickOne = Math.random() > 0.5 ? solo : styles.b
const count = 3
const nothing = null
export function f() { const inner = solo; return inner }
`)
        expect(
            analysis.bindings.map((binding) => [
                binding.name,
                shape(binding.value),
            ])
        ).toEqual([
            ['styles', { call: 0 }],
            ['solo', { call: 1 }],
            ['alias', { member: 'a', of: { local: 'styles' } }],
            [
                'pickOne',
                {
                    either: [
                        { local: 'solo' },
                        { member: 'b', of: { local: 'styles' } },
                    ],
                },
            ],
            ['nothing', 'empty'],
        ])
    })

    test('exports: declarations, lists, defaults and re-exports', () => {
        const text = `${HEADER}export const a = solo, { b } = { b: 1 }
export function F() {}
export { styles as sheet, main as again }
export { x as y, default as z } from './other'
export * from './all'
export * as ns from './space'
export type { Unused }
export interface I {}
export default solo
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([])
        expect(analysis.exports).toEqual([
            { kind: 'local', name: 'a', local: 'a' },
            { kind: 'local', name: 'b', local: 'b' },
            { kind: 'local', name: 'F', local: 'F' },
            { kind: 'local', name: 'sheet', local: 'styles' },
            { kind: 'reexport', name: 'again', import: 0, imported: 'primary' },
            { kind: 'reexport', name: 'y', import: 2, imported: 'x' },
            { kind: 'reexport', name: 'z', import: 2, imported: 'default' },
            { kind: 'reexport', name: '*', import: 3, imported: '*' },
            { kind: 'reexport', name: 'ns', import: 4, imported: '*' },
            { kind: 'local', name: 'default', local: 'solo' },
        ])
        expect(
            analysis.imports
                .slice(2)
                .map((record) => [
                    record.specifier,
                    record.names,
                    record.namespace,
                ])
        ).toEqual([
            ['./other', [], null],
            ['./all', [], null],
            ['./space', [], null],
        ])
    })
})
