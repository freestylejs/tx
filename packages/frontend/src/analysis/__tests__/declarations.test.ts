/**
 * The declaration forms: `tx.create` and `tx.style` bound to top-level consts, their style objects (keys,
 * `utilities`, `$variant` nesting) and the ranges of every name and class as written.
 */
import { describe, expect, test } from 'vitest'
import { analyze, callOf, FACADE, problems, slice } from './support.ts'

describe('tx.create', () => {
    const text = `${FACADE}export const styles = tx.create({
    button: { padding: 'p-4', color: ['text-white', "bg-blue-600"] },
    'card-title': { utilities: \`truncate\` },
})
`
    const analysis = analyze(text)

    test('reads each named style as a style node', () => {
        expect(problems(analysis)).toEqual([])
        const call = callOf(analysis, 0, 'create')
        expect(call.declaration).toBe('styles')
        expect(call.members.map((member) => member.name)).toEqual([
            'button',
            'card-title',
        ])
        expect(call.members[0]!.style.entries).toMatchObject([
            {
                kind: 'write',
                key: 'padding',
                value: { values: [{ value: 'p-4' }] },
            },
            {
                kind: 'write',
                key: 'color',
                value: {
                    values: [{ value: 'text-white' }, { value: 'bg-blue-600' }],
                },
            },
        ])
        expect(call.members[1]!.style.entries).toMatchObject([
            {
                kind: 'write',
                key: 'utilities',
                value: { values: [{ value: 'truncate' }] },
            },
        ])
    })

    test('names and classes carry the range of their text, quotes excluded', () => {
        const call = callOf(analysis, 0, 'create')
        expect(
            call.members.map((member) => slice(text, member.nameRange))
        ).toEqual(['button', 'card-title'])
        const writes = call.members.flatMap((member) => member.style.entries)
        expect(
            writes.map((entry) =>
                entry.kind === 'write' ? slice(text, entry.keyRange) : ''
            )
        ).toEqual(['padding', 'color', 'utilities'])
        const classes = writes.flatMap((entry) =>
            entry.kind === 'write'
                ? entry.value.values.flatMap((item) =>
                      item.kind === 'class' ? [item] : []
                  )
                : []
        )
        expect(classes.map((literal) => slice(text, literal.range))).toEqual(
            classes.map((literal) => literal.value)
        )
        expect(slice(text, call.range).startsWith('tx.create(')).toBe(true)
        expect(slice(text, call.range).endsWith('})')).toBe(true)
    })

    test('the module binds the call and exports the const', () => {
        expect(analysis.bindings).toEqual([
            {
                name: 'styles',
                value: {
                    kind: 'call',
                    call: 0,
                    range: callOf(analysis, 0, 'create').range,
                },
                range: expect.any(Array),
            },
        ])
        expect(analysis.exports).toEqual([
            { kind: 'local', name: 'styles', local: 'styles' },
        ])
    })
})

describe('tx.style', () => {
    test('nests $variants to any depth, names without the $', () => {
        const text = `${FACADE}const card = tx.style({
    padding: 'p-4',
    $hover: { color: 'text-red-500', $md: { $dark: { color: ['text-white'] } } },
    "$focus-visible": { outlineStyle: 'outline-solid' },
})
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([])
        const call = callOf(analysis, 0, 'style')
        expect(call.declaration).toBe('card')
        const [write, hover, focus] = call.style.entries
        expect(write).toMatchObject({ kind: 'write', key: 'padding' })
        expect(hover).toMatchObject({
            kind: 'variant',
            name: 'hover',
            style: {
                entries: [
                    { kind: 'write', key: 'color' },
                    {
                        kind: 'variant',
                        name: 'md',
                        style: {
                            entries: [
                                {
                                    kind: 'variant',
                                    name: 'dark',
                                    style: { entries: [{ key: 'color' }] },
                                },
                            ],
                        },
                    },
                ],
            },
        })
        expect(focus).toMatchObject({ kind: 'variant', name: 'focus-visible' })
        const names = [hover, focus].map((entry) =>
            entry?.kind === 'variant' ? slice(text, entry.nameRange) : ''
        )
        expect(names).toEqual(['hover', 'focus-visible'])
        expect(slice(text, hover!.range).startsWith('$hover:')).toBe(true)
    })

    test('looks through as, satisfies, ! and parentheses', () => {
        const text = `${FACADE}type S = Record<string, unknown>
export const a = (tx.style({ padding: 'p-4' as const }) as S)
export const b = tx.style(({ margin: ['m-2' as const] }) satisfies S)!
export const c = tx.create({ x: { gap: 'gap-1' } satisfies S }) as const
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([])
        expect(
            analysis.calls.map((call) => [call.method, call.declaration])
        ).toEqual([
            ['style', 'a'],
            ['style', 'b'],
            ['create', 'c'],
        ])
        expect(callOf(analysis, 1, 'style').style.entries).toMatchObject([
            { key: 'margin', value: { values: [{ value: 'm-2' }] } },
        ])
        expect(
            analysis.bindings.map((binding) => [
                binding.name,
                binding.value.kind,
            ])
        ).toEqual([
            ['a', 'call'],
            ['b', 'call'],
            ['c', 'call'],
        ])
    })

    test('values are kept as written: no variant splitting, no key validation', () => {
        const analysis = analyze(
            `${FACADE}const s = tx.style({ notAKey: 'hover:md:p-4 !flex', $: { x: 'y' } })\n`
        )
        expect(problems(analysis)).toEqual([])
        expect(callOf(analysis, 0, 'style').style.entries).toMatchObject([
            {
                kind: 'write',
                key: 'notAKey',
                value: { values: [{ value: 'hover:md:p-4 !flex' }] },
            },
            { kind: 'variant', name: '' },
        ])
    })
})

describe('the facade', () => {
    test('is named tx from @tailwind-x/core or an entry, under any local name', () => {
        const entry = analyze(
            "import { tx as t } from '@tailwind-x/core/entries/app'\nconst s = t.style({ padding: 'p-1' })\n"
        )
        expect(entry.facade).toEqual({
            specifier: '@tailwind-x/core/entries/app',
            locals: ['t'],
            ranges: [[0, 54]],
            references: [{ range: [65, 66], kind: 'owned' }],
        })
        expect(entry.calls).toHaveLength(1)
    })

    test('the residual deletes the import, or only the tx specifier when it imports other values', () => {
        const alone = `import { tx, type TxStyle } from '@tailwind-x/core'\nconst s = tx.style({ padding: 'p-1' })\n`
        expect(
            analyze(alone).facade?.ranges.map((range) => slice(alone, range))
        ).toEqual(["import { tx, type TxStyle } from '@tailwind-x/core'"])
        const first = `import { tx, other } from '@tailwind-x/core'\nother(tx.style)\n`
        expect(
            analyze(first).facade?.ranges.map((range) => slice(first, range))
        ).toEqual(['tx, '])
        const last = `import { other, tx } from '@tailwind-x/core'\nother()\n`
        expect(
            analyze(last).facade?.ranges.map((range) => slice(last, range))
        ).toEqual([', tx'])
    })

    test('a shadowing binding is not the facade', () => {
        const text = `${FACADE}function f(tx: { style(x: unknown): unknown }) {
    return tx.style({ padding: 1 })
}
const tx2 = { style: (x: unknown) => x }
export const g = () => tx2.style({})
`
        const analysis = analyze(text)
        expect(problems(analysis)).toEqual([])
        expect(analysis.calls).toEqual([])
        expect(analysis.owned).toEqual([])
    })

    test('no facade import: no calls, nothing owned, the projection is the text', () => {
        const text =
            "const tx = { style: (x: object) => x }\nexport const s = tx.style({ padding: 'p-4' })\n"
        const analysis = analyze(text)
        expect(analysis.facade).toBeNull()
        expect(analysis.calls).toEqual([])
        expect(analysis.projection).toBe(text)
    })

    test('typeof tx in a type is allowed', () => {
        const analysis = analyze(
            `${FACADE}type Tx = typeof tx\ntype S = typeof tx.style\nexport type { Tx, S }\n`
        )
        expect(problems(analysis)).toEqual([])
    })
})
