/**
 * Variables (keys-and-merging §5, styling guide "Dynamic values"): a `tx.css.variable(K)` materializes, where a style
 * reads its `.ref`, on the utility root of `K` whose probe `<root>-(--tx-probe)` reads the probe and a contract of `K`
 * alone admits, the widest one; `tx.member(P, ref)` on the root a contract of `P` alone admits. `variable.set(value)`
 * in `tx.props` binds the value in `style`. Real sources through the frontend, then both prefetch rounds and the
 * compiler, with a fact table standing for the host.
 */
import assert from 'node:assert/strict'
import { declarationCells } from '@tailwind-x/model'
import { props, type ResidualStyleHandle } from '@tailwind-x/runtime/merge'
import { describe, test } from 'vitest'
import { execute } from './support/execute.ts'
import { compileSources } from './support/sources.ts'

const cellsOf = (...properties: string[]): string[] =>
    properties.flatMap((property) =>
        declarationCells({ property, link: false })
    )

/** Dynamic templates (`<root>-(*)`) and a few plain classes, with the cells Tailwind's declarations give them. */
const FACTS = {
    'w-(*)': { key: 'width', cells: cellsOf('width') },
    // size-* sets height too: a contract of width alone refuses it.
    'size-(*)': {
        key: 'width',
        cells: cellsOf('height', 'width'),
        properties: ['width', 'height'],
    },
    'p-(*)': { key: 'padding', cells: cellsOf('padding') },
    'px-(*)': { key: 'padding', cells: cellsOf('paddingInline') },
    'py-(*)': { key: 'padding', cells: cellsOf('paddingBlock') },
    'text-(*)': { key: 'color', cells: cellsOf('color') },
    'w-8': { key: 'width', cells: cellsOf('width') },
    'text-red-600': { key: 'color', cells: cellsOf('color') },
} as const

const compile = (sources: Readonly<Record<string, string>>) =>
    compileSources(sources, FACTS)

const FACADE = `import { tx } from '@tailwind-x/core'\n`

describe('tx.css.variable(): the root its key selects', () => {
    test('width takes w-(--…): size-* also sets height, outside width', () => {
        const { codes, prefetched, out } = compile({
            'a.ts': `${FACADE}const progress = tx.css.variable('width', { name: 'progress' })
const bar = tx.style({ width: progress.ref })
export const view = (n: number) => tx.props(bar, progress.set(n))
`,
        })
        assert.deepEqual(codes, [])
        assert.ok(prefetched.includes('size-(--tx-probe)'))
        assert.ok(prefetched.includes('w-(--tx-probe)'))
        assert.ok(prefetched.includes('w-(--tx-app-progress)'))
        const [declaration, style, view] = out('a.ts').trimStart().split('\n')
        assert.equal(
            declaration,
            'const progress = {"set":(value)=>({"__txVariable":1,"name":"--tx-app-progress","value":value})}'
        )
        assert.match(
            style!,
            /^const bar = \{"__txStyle":1,"bundles":\[\["width",\[\["w-\(--tx-app-progress\)",/u
        )
        assert.equal(
            view,
            'export const view = (n: number) => ({"className":"w-(--tx-app-progress)","style":{"--tx-app-progress":(n)}})'
        )
    })

    test('padding takes the widest root: p-* contains px-* and py-*', () => {
        const { codes, out } = compile({
            'a.ts': `${FACADE}const pad = tx.css.variable('padding', { name: 'pad' })
const card = tx.style({ padding: pad.ref })
export const cardClass = tx.className(card)
`,
        })
        assert.deepEqual(codes, [])
        assert.match(
            out('a.ts'),
            /export const cardClass = "p-\(--tx-app-pad\)"/u
        )
    })

    test('tx.member aims the variable at one direction: px-* for paddingInline, py-* for paddingBlock', () => {
        const { codes, out } = compile({
            'a.ts': `${FACADE}const pad = tx.css.variable('padding', { name: 'pad' })
const x = tx.style({ padding: tx.member('paddingInline', pad.ref) })
const y = tx.style({ padding: tx.member('paddingBlock', pad.ref) })
export const inline = tx.className(x)
export const block = tx.className(y)
`,
        })
        assert.deepEqual(codes, [])
        assert.match(out('a.ts'), /inline = "px-\(--tx-app-pad\)"/u)
        assert.match(out('a.ts'), /block = "py-\(--tx-app-pad\)"/u)
    })

    test('an imported variable materializes and binds under its declaring module’s name', () => {
        const { codes, out } = compile({
            'vars.ts': `${FACADE}export const tint = tx.css.variable('color', { name: 'tint' })
`,
            'b.ts': `${FACADE}import { tint } from './vars.ts'
const label = tx.style({ color: tint.ref })
export const view = (c: string) => tx.props(label, tint.set(c))
`,
        })
        assert.deepEqual(codes, [])
        assert.match(
            out('b.ts'),
            /view = \(c: string\) => \(\{"className":"text-\(--tx-app-tint\)","style":\{"--tx-app-tint":\(c\)\}\}\)/u
        )
    })
})

describe('tx.props with bindings', () => {
    test('folded variable bindings evaluate values once in source order and keep canonical style keys', () => {
        const { codes, out } = compile({
            'a.ts': `${FACADE}const b = tx.css.variable('width', { name: 'b' })
const a = tx.css.variable('color', { name: 'a' })
export const box = tx.style({ width: b.ref, color: a.ref })
export const view = (next) => tx.props(b.set(next('b')), box, a.set(next('a')))
`,
        })
        assert.deepEqual(codes, [])
        const text = out('a.ts')
        assert.doesNotMatch(text, /@tailwind-x\/runtime/u)
        const { view, box } = execute(text) as {
            view: (next: (name: string) => string) => ReturnType<typeof props>
            box: ResidualStyleHandle
        }
        const expectedLog: string[] = []
        const actualLog: string[] = []
        const next = (log: string[], name: string) => {
            log.push(name)
            return name === 'b' ? `${log.length}px` : `rgb(${log.length},0,0)`
        }
        const expected = props(
            {
                __txVariable: 1,
                name: '--tx-app-b',
                value: next(expectedLog, 'b'),
            },
            box,
            {
                __txVariable: 1,
                name: '--tx-app-a',
                value: next(expectedLog, 'a'),
            }
        )
        const actual = view((name) => next(actualLog, name))
        assert.deepEqual(actualLog, expectedLog)
        assert.deepEqual(actual, expected)
        assert.deepEqual(Object.keys(actual.style!), [
            '--tx-app-a',
            '--tx-app-b',
        ])
    })

    test('two bindings of one variable go to the runtime, which keeps the last', () => {
        const { codes, out } = compile({
            'a.ts': `${FACADE}const w = tx.css.variable('width', { name: 'w' })
export const view = (x: number, y: number) => tx.props(w.set(x), w.set(y))
`,
        })
        assert.deepEqual(codes, [])
        assert.match(
            out('a.ts'),
            /__txRuntime\.props\(\{"__txVariable":1,"name":"--tx-app-w","value":\(x\)\}, \{"__txVariable":1,"name":"--tx-app-w","value":\(y\)\}\)/u
        )
    })

    test('a binding next to a dynamic style goes to the runtime as a binding literal', () => {
        const { codes, out } = compile({
            'a.ts': `${FACADE}const w = tx.css.variable('width', { name: 'w' })
const on = tx.style({ color: 'text-red-600' })
export const view = (x: number, active: boolean) => tx.props(active && on, w.set(x))
`,
        })
        assert.deepEqual(codes, [])
        assert.match(
            out('a.ts'),
            /__txRuntime\.props\(\(active\) && \{"__txStyle":1,.*\}, \{"__txVariable":1,"name":"--tx-app-w","value":\(x\)\}\)/u
        )
    })

    test('a folded object stays an expression in an arrow body', () => {
        const { out } = compile({
            'a.ts': `${FACADE}const box = tx.style({ width: 'w-8' })
export const view = () => tx.props(box)
export const both = () => tx.compose(box)
`,
        })
        assert.match(out('a.ts'), /view = \(\) => \(\{"className":"w-8"\}\)/u)
        assert.match(out('a.ts'), /both = \(\) => \(\{"__txStyle":1,/u)
    })
})

describe('variable problems', () => {
    test('a key with no root that takes a variable is TX1204; a directional property is no key, TX1209', () => {
        const { codes } = compile({
            'a.ts': `${FACADE}const f = tx.css.variable('flex', { name: 'f' })
const g = tx.css.variable('paddingInline', { name: 'g' })
`,
        })
        assert.deepEqual(codes, ['TX1204', 'TX1209'])
    })

    test('two declarations of one name in an entry are TX1703', () => {
        const { program, codes } = compile({
            'a.ts': `${FACADE}export const w = tx.css.variable('width', { name: 'w' })\n`,
            'b.ts': `${FACADE}export const w = tx.css.variable('width', { name: 'w' })\n`,
        })
        assert.deepEqual(codes, ['TX1703'])
        assert.equal(program.diagnostics[0]!.location?.file, 'b.ts')
    })

    test('a variable of another key is TX1203 where it is read', () => {
        const { codes } = compile({
            'a.ts': `${FACADE}const pad = tx.css.variable('padding', { name: 'pad' })
export const s = tx.style({ width: pad.ref })
`,
        })
        assert.deepEqual(codes, ['TX1203'])
    })

    test('tx.member with a property outside the key’s group is TX1203', () => {
        const { codes } = compile({
            'a.ts': `${FACADE}const pad = tx.css.variable('padding', { name: 'pad' })
export const s = tx.style({ padding: tx.member('marginTop', pad.ref) })
`,
        })
        assert.deepEqual(codes, ['TX1203'])
    })

    test('a variable without .ref in a style is TX1006; a variable as a style in tx.props is TX1006', () => {
        const { codes } = compile({
            'a.ts': `${FACADE}const w = tx.css.variable('width', { name: 'w' })
export const s = tx.style({ width: w })
export const p = tx.props(w)
`,
        })
        assert.deepEqual(codes, ['TX1006', 'TX1006'])
    })

    test('.set on a value that is not a variable is TX1006', () => {
        const { codes } = compile({
            'a.ts': `${FACADE}const box = tx.style({ width: 'w-8' })
export const p = (x: number) => tx.props(box.set(x))
`,
        })
        assert.deepEqual(codes, ['TX1006'])
    })
})
