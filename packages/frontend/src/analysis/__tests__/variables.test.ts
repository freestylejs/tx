/**
 * Variables and value items (keys-and-merging §5): `tx.css.variable()` declarations, the items of a key's value
 * (`tx.css.raw`, `progress.ref`, `tx.member`), and `variable.set(…)` bindings at use sites.
 */
import { describe, expect, test } from 'vitest'
import type { StyleNode, ValueItem } from '../module_analysis.ts'
import { analyze, callOf, codes, FACADE, problems, slice } from './support.ts'

const VARIABLE = `${FACADE}const progress = tx.css.variable('width', { name: 'progress' })\n`

/** The items of the first write of a style. */
function itemsOf(style: StyleNode): readonly ValueItem[] {
    const write = style.entries.find((entry) => entry.kind === 'write')
    if (write?.kind !== 'write') throw new Error('no write')
    return write.value.values
}

describe('tx.css.variable()', () => {
    test('a top-level const declares a variable: its key and name as written', () => {
        const analysis = analyze(VARIABLE)
        expect(codes(analysis)).toEqual([])
        const call = callOf(analysis, 0, 'variable')
        expect(call.declaration).toBe('progress')
        expect(call.key?.value).toBe('width')
        expect(call.name?.value).toBe('progress')
        expect(slice(VARIABLE, call.name!.range)).toBe('progress')
    })

    test('declared inside a function it is TX1003, named as written', () => {
        const analysis = analyze(
            `${FACADE}export function f() {\n    return tx.css.variable('width', { name: 'p' })\n}\n`
        )
        expect(problems(analysis)).toEqual([
            'TX1003 tx.css.variable() is declared at the top level of the module, not inside a function',
        ])
        expect(analysis.diagnostics[0]!.suggestedResolution).toContain(
            'tx.css.variable(...)'
        )
    })

    test.each([
        ['no options', "tx.css.variable('width')"],
        ['a name that is not a literal', "tx.css.variable('width', { name })"],
        ['a key that is not a literal', "tx.css.variable(key, { name: 'p' })"],
        [
            'another option',
            "tx.css.variable('width', { name: 'p', initial: '0' })",
        ],
        ['a spread option', "tx.css.variable('width', { ...options })"],
        [
            'a name that is no CSS identifier',
            "tx.css.variable('width', { name: '1 bar' })",
        ],
    ])('%s is TX1001', (_name, call) => {
        const analysis = analyze(
            `${FACADE}declare const name: string, key: string, options: object\nconst v = ${call}\n`
        )
        expect(codes(analysis)).toEqual(['TX1001'])
        expect(callOf(analysis, 0, 'variable').name).toBeNull()
    })

    test('an empty name is TX1202', () => {
        const analysis = analyze(
            `${FACADE}const v = tx.css.variable('width', { name: '' })\n`
        )
        expect(codes(analysis)).toEqual(['TX1202'])
    })
})

describe('the items of a key’s value', () => {
    test('progress.ref is a reference the compiler resolves', () => {
        const text = `${VARIABLE}const bar = tx.style({ width: progress.ref, height: 'h-2' })\n`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const [item] = itemsOf(callOf(analysis, 1, 'style').style)
        expect(item?.kind).toBe('ref')
        if (item?.kind !== 'ref') return
        expect(slice(text, item.range)).toBe('progress.ref')
        expect(item.ref).toMatchObject({
            kind: 'member',
            name: 'ref',
            object: { kind: 'local', name: 'progress' },
        })
    })

    test('an imported variable is a reference too', () => {
        const text = `${FACADE}import { progress } from './vars'\nconst bar = tx.style({ width: [progress.ref] })\n`
        const [item] = itemsOf(callOf(analyze(text), 0, 'style').style)
        expect(item).toMatchObject({
            kind: 'ref',
            ref: {
                kind: 'member',
                object: { kind: 'import', name: 'progress' },
            },
        })
    })

    test('tx.css.raw("…") is a class written with explicit intent', () => {
        const text = `${FACADE}const s = tx.style({ backgroundColor: ['bg-white', tx.css.raw('bg-[#fff]')] })\n`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const items = itemsOf(callOf(analysis, 0, 'style').style)
        expect(items.map((item) => item.kind)).toEqual(['class', 'raw'])
        const raw = items[1]!
        if (raw.kind !== 'raw') return
        expect(raw.value).toBe('bg-[#fff]')
        expect(slice(text, raw.range)).toBe('bg-[#fff]')
        expect(slice(text, raw.call)).toBe("tx.css.raw('bg-[#fff]')")
        // The style call owns the item: one owned range, no call of its own.
        expect(analysis.calls).toHaveLength(1)
    })

    test('tx.member("paddingInline", ref) aims a reference at one direction', () => {
        const text = `${VARIABLE.replace("'width'", "'padding'")}const s = tx.style({ padding: [tx.member('paddingInline', progress.ref)] })\n`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const [item] = itemsOf(callOf(analysis, 1, 'style').style)
        expect(item?.kind).toBe('member')
        if (item?.kind !== 'member') return
        expect(item.property.value).toBe('paddingInline')
        expect(item.ref).toMatchObject({ kind: 'member', name: 'ref' })
    })

    test.each([
        ['tx.member with a class string', "tx.member('paddingInline', 'px-2')"],
        ['tx.member with one argument', "tx.member('paddingInline')"],
        ['tx.css.raw of a non-literal', 'tx.css.raw(name)'],
        ['a runtime value', 'name'],
    ])('%s is TX1001', (_name, value) => {
        const analysis = analyze(
            `${FACADE}declare const name: string\nconst s = tx.style({ padding: ${value} })\n`
        )
        expect(codes(analysis)).toEqual(['TX1001'])
    })

    test.each([
        ['a raw class outside a style', "const r = tx.css.raw('w-4')"],
        [
            'a member inside tx.props',
            "export const f = () => tx.props(tx.member('paddingInline', x))",
        ],
    ])('%s is TX1003', (_name, body) => {
        const analysis = analyze(`${FACADE}declare const x: string\n${body}\n`)
        expect(codes(analysis)).toEqual(['TX1003'])
    })
})

describe('variable.set(…) at a use site', () => {
    test('tx.props takes a binding: the variable and the value as written', () => {
        const text = `${VARIABLE}const bar = tx.style({ width: progress.ref })\nexport const f = (n: number) => tx.props(bar, progress.set(\`\${n}%\`))\n`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const props = callOf(analysis, 2, 'props')
        const binding = props.args[1]!
        expect(binding.kind).toBe('set')
        if (binding.kind !== 'set') return
        expect(binding.variable).toMatchObject({
            kind: 'local',
            name: 'progress',
        })
        expect(slice(text, binding.value)).toBe('`${n}%`')
    })

    test.each(['className', 'compose'])(
        'tx.%s refuses a binding with TX1001',
        (method) => {
            const analysis = analyze(
                `${VARIABLE}export const f = () => tx.${method}(progress.set(1))\n`
            )
            expect(codes(analysis)).toEqual(['TX1001'])
            expect(problems(analysis)[0]).toContain('tx.props()')
        }
    )
})
