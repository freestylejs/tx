/**
 * Conditional folding (architecture §4.6): a `tx.props` / `tx.className` whose operands are static
 * or flat conditionals over static styles, at most three, folds to a table of every combination's static fold, indexed
 * by the conditions' truthiness. The emitted module runs with the real runtime, and every combination equals the
 * runtime merge over the same handles; conditions run once each, in source order.
 */
import assert from 'node:assert/strict'
import * as merge from '@tailwind-x/runtime/merge'
import { describe, test } from 'vitest'
import { execute } from './support/execute.ts'
import { compileSources } from './support/sources.ts'

const FACTS = {
    'p-4': { key: 'padding', cells: ['paddingTop', 'paddingBottom'] },
    'pt-2': { key: 'padding', cells: ['paddingTop'] },
    'text-white': { key: 'color', cells: ['color'] },
    'bg-red-50': { key: 'backgroundColor', cells: ['backgroundColor'] },
    'bg-blue-600': { key: 'backgroundColor', cells: ['backgroundColor'] },
    'font-bold': { key: 'fontWeight', cells: ['fontWeight'] },
} as const

const SHEET = `import { tx } from '@tailwind-x/core'
export const base = tx.style({ padding: 'p-4', color: 'text-white' })
export const over = tx.style({ padding: 'pt-2' })
export const red = tx.style({ backgroundColor: 'bg-red-50' })
export const blue = tx.style({ backgroundColor: 'bg-blue-600' })
export const bold = tx.style({ fontWeight: 'font-bold' })
`

type Handle = merge.ResidualStyleHandle

const compile = (body: string) => {
    const result = compileSources({ 'app.ts': `${SHEET}${body}` }, FACTS)
    assert.deepEqual(result.codes, [])
    return result.out('app.ts')
}

const BOOLEANS = [false, true] as const

describe('a conditional fold', () => {
    test('logical fallback preserves falsy branches, truthy empty handles and evaluation order', () => {
        const text = compile(`const empty = tx.compose()
export const inlineNull = (a, b) => tx.className((a && (b ? red : null)) || blue)
export const inlineFalse = (a, b) => tx.className((a && (b ? red : false)) || blue)
export const inlineUndefined = (a, b) => tx.className((a && (b ? red : undefined)) || blue)
export const inlineEmpty = (a, b) => tx.className((a && (b ? red : empty)) || blue)
export const split = (a, b) => { const chosen = (a && (b ? red : null)) || blue; return tx.className(chosen) }
export const flat = (a, b) => tx.className(a && b ? red : blue)
export const effects = (log, a, b) => tx.className((log.push('before'), true) && bold, ((log.push('a'), a) && ((log.push('b'), b) ? red : null)) || ((log.push('fallback'), true) && blue), (log.push('after'), true) && over)
`)
        type Choose = (a: boolean, b: boolean) => string
        const result = execute(text) as {
            inlineNull: Choose
            inlineFalse: Choose
            inlineUndefined: Choose
            inlineEmpty: Choose
            split: Choose
            flat: Choose
            effects: (log: string[], a: boolean, b: boolean) => string
            red: Handle
            blue: Handle
            bold: Handle
            over: Handle
        }
        for (const a of BOOLEANS)
            for (const b of BOOLEANS) {
                const expected = merge.className(
                    (a && (b ? result.red : null)) || result.blue
                )
                assert.equal(result.inlineNull(a, b), expected)
                assert.equal(result.inlineFalse(a, b), expected)
                assert.equal(result.inlineUndefined(a, b), expected)
                assert.equal(result.split(a, b), expected)
                assert.equal(result.flat(a, b), expected)
                assert.equal(result.inlineEmpty(a, b), a && !b ? '' : expected)
                const log: string[] = []
                assert.equal(
                    result.effects(log, a, b),
                    merge.className(
                        result.bold,
                        (a && (b ? result.red : null)) || result.blue,
                        result.over
                    )
                )
                assert.deepEqual(log, [
                    'before',
                    'a',
                    ...(a ? ['b'] : []),
                    ...(!a || !b ? ['fallback'] : []),
                    'after',
                ])
            }
    })

    test('a proven truthy fallback operand retains the flat conditional fold', () => {
        const text =
            compile(`export const pick = (on) => tx.className((on && red) || blue)
export const empty = (on) => tx.className((on && []) || blue)
`)
        assert.doesNotMatch(text, /@tailwind-x\/runtime/u)
        const { pick, empty } = execute(text) as {
            pick: (on: boolean) => string
            empty: (on: boolean) => string
        }
        assert.equal(pick(true), 'bg-red-50')
        assert.equal(pick(false), 'bg-blue-600')
        assert.equal(empty(true), '')
        assert.equal(empty(false), 'bg-blue-600')
    })

    test('&& and ?: operands fold to a table; every combination equals the runtime merge; no runtime is imported', () => {
        const text =
            compile(`export const pick = (on, dark) => tx.className(base, on && over, dark ? red : blue)
export const pickProps = (on, dark) => tx.props(base, on && over, dark ? red : blue)
`)
        assert.doesNotMatch(text, /@tailwind-x\/runtime/u)
        assert.match(
            text,
            /\(\[(?:"[^"]*",){3}"[^"]*"\]\[\(\(on\) \? 1 : 0\) \| \(\(dark\) \? 2 : 0\)\]\)/u
        )
        const { pick, pickProps, base, over, red, blue } = execute(text) as {
            pick: (on: boolean, dark: boolean) => string
            pickProps: (on: boolean, dark: boolean) => { className: string }
            base: Handle
            over: Handle
            red: Handle
            blue: Handle
        }
        for (const on of BOOLEANS)
            for (const dark of BOOLEANS) {
                const expected = merge.className(
                    base,
                    on && over,
                    dark ? red : blue
                )
                assert.equal(pick(on, dark), expected, `${on} ${dark}`)
                assert.deepEqual(pickProps(on, dark), { className: expected })
            }
        assert.equal(pick(true, true), 'text-white pt-2 bg-red-50')
    })

    test('each condition is written once and evaluated once, in source order', () => {
        const text = compile(
            `export const run = (log) => tx.className(base, (log.push('a'), true) && over, (log.push('b'), false) ? red : blue)\n`
        )
        const { run } = execute(text) as { run: (log: string[]) => string }
        const log: string[] = []
        assert.equal(run(log), 'text-white pt-2 bg-blue-600')
        assert.deepEqual(log, ['a', 'b'])
    })

    test('three conditions are a table of eight; a fourth keeps the runtime call', () => {
        const three = compile(
            `export const three = (a, b, c) => tx.className(a && over, b && red, c && bold)\n`
        )
        assert.doesNotMatch(three, /@tailwind-x\/runtime/u)
        const { three: run } = execute(three) as {
            three: (a: boolean, b: boolean, c: boolean) => string
        }
        assert.equal(run(true, false, true), 'pt-2 font-bold')
        assert.equal(run(false, false, false), '')
        const four = compile(
            `export const four = (a, b, c, d) => tx.className(a && over, b && red, c && bold, d && blue)\n`
        )
        assert.match(four, /__txRuntime\.className\(/u)
        assert.match(four, /@tailwind-x\/runtime\/merge/u)
    })

    test('a nested conditional, a compose and a dynamic operand keep the runtime call', () => {
        const text =
            compile(`export const nested = (on, dark) => tx.className(on && (dark ? red : blue))
export const composed = (on) => tx.compose(base, on && over)
export const dynamic = (style) => tx.className(base, style)
`)
        assert.match(text, /export const nested = .*__txRuntime\.className\(/u)
        assert.match(text, /export const composed = .*__txRuntime\.compose\(/u)
        assert.match(text, /export const dynamic = .*__txRuntime\.className\(/u)
    })
})
