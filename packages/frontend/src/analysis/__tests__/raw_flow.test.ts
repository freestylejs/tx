/**
 * Raw class consumers (`ModuleAnalysis.rawUses`): per consumer, per flow kind of the module's own dataflow, and the
 * paths it does not follow (silently). Each use is shown as `consumer: reported text <- reference texts`.
 */
import { describe, expect, test } from 'vitest'
import type { ValueNode } from '../module_analysis.ts'
import { analyze, FACADE, slice } from './support.ts'

const SHEET = `${FACADE}const s = tx.create({ base: { display: 'flex' }, active: { color: 'text-black' }, idle: { color: 'text-white' } })\n`

function leaves(value: ValueNode): ValueNode[] {
    return value.kind === 'list' ? value.elements.flatMap(leaves) : [value]
}

/** Each raw use of `body` (after the sheet) as `consumer: reported <- references`. */
function uses(body: string, prefix = SHEET): string[] {
    const text = prefix + body
    const analysis = analyze(text)
    expect(analysis.diagnostics.map((item) => item.message)).toEqual([])
    return analysis.rawUses.map(
        (use) =>
            `${use.consumer}: ${slice(text, use.range)} <- ${leaves(use.value)
                .map((leaf) => slice(text, leaf.range))
                .join(' | ')}`
    )
}

describe('consumers', () => {
    test.each([
        [
            'a JSX className',
            'export const A = () => <div className={s.active} />\n',
            ['className: s.active <- s.active'],
        ],
        [
            'a JSX class',
            'export const A = () => <div class={s.active} />\n',
            ['class: s.active <- s.active'],
        ],
        [
            'a className property',
            'export const p = { className: s.active }\n',
            ['className property: s.active <- s.active'],
        ],
        [
            'a class property',
            "export const p = { 'class': s.active }\n",
            ['class property: s.active <- s.active'],
        ],
        [
            'a className assignment',
            'export function f(el: any) { el.className = s.active }\n',
            ['className property: s.active <- s.active'],
        ],
        [
            'clsx',
            'declare const clsx: any\nexport const c = clsx("p-1", s.active)\n',
            ['clsx(): s.active <- s.active'],
        ],
        [
            'classnames',
            'declare const classnames: any\nexport const c = classnames(s.active)\n',
            ['classnames(): s.active <- s.active'],
        ],
        [
            'cx',
            'declare const cx: any\nexport const c = cx(s.active)\n',
            ['cx(): s.active <- s.active'],
        ],
        [
            'twMerge',
            'declare const twMerge: any\nexport const c = twMerge(s.active)\n',
            ['twMerge(): s.active <- s.active'],
        ],
        [
            'cva with a style in its variants',
            "declare const cva: any\nexport const c = cva('p-1', { variants: { tone: { on: s.active } } })\n",
            ['cva(): { variants: { tone: { on: s.active } } } <- s.active'],
        ],
        [
            'any import of clsx, by any name',
            "import cn from 'clsx'\nexport const c = cn(s.active)\n",
            ['cn(): s.active <- s.active'],
        ],
        [
            'a tagged template',
            'declare const css: any\nexport const c = css`a ${s.active}`\n',
            ['tagged template: s.active <- s.active'],
        ],
        [
            'a template literal in a className',
            'export const A = () => <div className={`p-1 ${s.active}`} />\n',
            ['className: `p-1 ${s.active}` <- s.active'],
        ],
        [
            'a whole sheet',
            'export const A = () => <div className={s} />\n',
            ['className: s <- tx.create('],
        ],
        [
            'an inline tx.compose',
            'export const A = () => <div className={tx.compose(s.base)} />\n',
            ['className: tx.compose(s.base) <- tx.compose(s.base)'],
        ],
    ])('%s', (_name, body, expected) => {
        const found = uses(body)
        expect(
            found.map((item) =>
                item.replace(/<- tx\.create\(.*$/su, '<- tx.create(')
            )
        ).toEqual(expected)
    })

    test('an import of a style', () => {
        expect(
            uses(
                "import { s as t } from './styles'\nexport const A = () => <div className={t.active} />\n",
                ''
            )
        ).toEqual(['className: t.active <- t.active'])
    })
})

describe('flows', () => {
    test.each([
        [
            'an alias',
            'export const A = () => { const st = s.active; return <div className={st} /> }\n',
            ['className: st <- s.active'],
        ],
        [
            'a conditional and a logical choice',
            'export const A = ({ on }: any) => <div className={on ? s.active : on && s.idle} />\n',
            ['className: on ? s.active : on && s.idle <- s.active | s.idle'],
        ],
        [
            'a helper return',
            'function pick(on: boolean) { return on ? s.active : s.idle }\nexport const A = ({ on }: any) => <div className={pick(on)} />\n',
            ['className: pick(on) <- s.active | s.idle'],
        ],
        [
            'a pass-through helper',
            'const id = (x: any) => x\nexport const A = () => { const h = id(s.active); return <div className={h} /> }\n',
            ['className: h <- s.active'],
        ],
        [
            'a parameter sink inside a helper, at the call site',
            'function raw(x: any) { return <div className={x} /> }\nexport const A = () => raw(s.active)\n',
            ['raw() → className: raw(s.active) <- s.active'],
        ],
        [
            'a destructured parameter sink, two calls deep',
            'declare const cx: any\nfunction inner({ v }: any) { return cx(v) }\nfunction outer(o: any) { return inner(o) }\nexport const A = () => outer({ v: s.active })\n',
            ['outer() → inner() → cx(): outer({ v: s.active }) <- s.active'],
        ],
        [
            'a spread argument',
            'function third(a: any, b: any, c: any) { return c }\nexport const A = ({ xs }: any) => <div className={third(...xs, s.active)} />\n',
            ['className: third(...xs, s.active) <- s.active'],
        ],
        [
            'a rest parameter',
            'declare const clsx: any\nfunction all(...items: any[]) { return clsx(items) }\nexport const A = () => all("a", s.active)\n',
            ['all() → clsx(): all("a", s.active) <- s.active'],
        ],
        [
            'mutual recursion',
            'function a(n: number, h: any): any { return n > 0 ? b(n - 1, h) : h }\nfunction b(n: number, h: any): any { return a(n, h) }\nexport const A = () => <div className={a(2, s.active)} />\n',
            ['className: a(2, s.active) <- s.active'],
        ],
        [
            'a captured closure',
            'function outer(x: any) { const inner = () => x; return inner() }\nexport const A = () => <div className={outer(s.active)} />\n',
            ['className: outer(s.active) <- s.active'],
        ],
        [
            'a sink in a callback closure',
            'declare const clsx: any\nfunction outer(x: any) { return [1].map(() => clsx(x)) }\nexport const A = () => outer(s.active)\n',
            ['outer() → clsx(): outer(s.active) <- s.active'],
        ],
        [
            'a container: an object field, an array item, a variant map',
            'const sizes = { sm: s.base, lg: s.active }\nconst list = [s.idle]\nexport const A = ({ size }: any) => <div className={sizes[size]} class={list[0]} />\n',
            [
                'className: sizes[size] <- s.base | s.active',
                'class: list[0] <- s.idle',
            ],
        ],
        [
            'destructuring a container',
            'export const A = () => { const { a, b: [c] } = { a: s.active, b: [s.idle] }; return <div className={a} class={c} /> }\n',
            ['className: a <- s.active', 'class: c <- s.idle'],
        ],
        [
            'a default parameter value',
            'function f({ st = s.idle }: any) { return <div className={st} /> }\nexport const A = () => f({})\n',
            ['className: st <- s.idle'],
        ],
        [
            'an uncalled helper with a captured style',
            'declare const clsx: any\nfunction never() { return clsx(s.active) }\n',
            ['clsx(): s.active <- s.active'],
        ],
    ])('%s', (_name, body, expected) => {
        expect(uses(body)).toEqual(expected)
    })
})

describe('not raw uses', () => {
    test.each([
        [
            'the supported outputs',
            'export const A = () => <div className={tx.className(s.active)} {...tx.props(s.base)} />\n',
        ],
        [
            'a shadowing local',
            "export const A = () => { const s = { active: 'px-2' }; return <div className={s.active} /> }\n",
        ],
        [
            'an uncalled own-parameter sink',
            'declare const clsx: any\nfunction later(x: any) { return clsx(x) }\n',
        ],
        [
            'an identity helper given a string',
            "const id = (x: any) => x\nexport const A = () => <div className={id('px-2')} {...tx.props(id(s.active))} />\n",
        ],
        [
            'a string field beside a style',
            "function pick(o: any) { return o.label }\nconst item = { label: 'px-2', style: s.active }\nexport const A = () => <div className={pick(item)} class={item.label} />\n",
        ],
        [
            'a style passed as a prop',
            'declare const B: any\nexport const A = () => <B xstyle={s.active} />\n',
        ],
        [
            'a className in a destructuring pattern',
            'export function A({ className }: any) { return className }\n',
        ],
        // Unsupported paths: the flow does not follow them, and says nothing.
        [
            'a helper imported from another module',
            "import { raw } from './helpers'\nexport const A = () => raw(s.active)\n",
        ],
        [
            'an unknown callback',
            'declare const clsx: any\nexport const c = [s.active].map(clsx)\n',
        ],
        [
            'a property written and read elsewhere',
            'declare const clsx: any\nconst o: any = {}\no.x = s.active\nexport const c = clsx(o.x)\n',
        ],
    ])('%s', (_name, body) => {
        expect(uses(body)).toEqual([])
    })
})
