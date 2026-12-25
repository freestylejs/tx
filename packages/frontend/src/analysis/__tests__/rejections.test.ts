/**
 * Every rejection of the analysis, one per documented cause: the code, the message and the place it names.
 */
import { describe, expect, test } from 'vitest'
import { analyze, codes, FACADE, problems } from './support.ts'

const SHEET = "const styles = tx.create({ a: { padding: 'p-1' } })\n"

/** The diagnostics of `body` after the facade import, each as `code @line:column`. */
function placed(body: string, fileName?: string): readonly string[] {
    return analyze(`${FACADE}${body}`, fileName).diagnostics.map(
        (diagnostic) =>
            `${diagnostic.code} @${diagnostic.location?.line}:${diagnostic.location?.column}`
    )
}

const only = (body: string): readonly string[] =>
    codes(analyze(`${FACADE}${body}`))

describe('TX1001: a value that is not static', () => {
    test.each([
        [
            'a runtime variable',
            "const v = 'p-1'\nconst s = tx.style({ padding: v })\n",
        ],
        [
            'a member of an object',
            'const s = tx.style({ padding: theme.padding })\n',
        ],
        [
            'template interpolation',
            'const n = 4\nconst s = tx.style({ padding: `p-${n}` })\n',
        ],
        ['an empty array', 'const s = tx.style({ padding: [] })\n'],
        [
            'an array element that is not a string',
            "const s = tx.style({ padding: ['p-1', 4] })\n",
        ],
        [
            'a nested array',
            "const s = tx.style({ padding: ['p-1', ['p-2']] })\n",
        ],
        [
            'an array hole',
            "const s = tx.style({ padding: ['p-1', , 'p-2'] })\n",
        ],
        [
            'a nested object under a plain key',
            "const s = tx.style({ padding: { x: 'p-1' } })\n",
        ],
        [
            'a variant that is not an object',
            "const s = tx.style({ $hover: 'p-1' })\n",
        ],
        [
            'a create member that is not an object',
            "const s = tx.create({ a: 'p-1' })\n",
        ],
        ['no argument', 'const s = tx.style()\n'],
        ['two arguments', 'const s = tx.style({}, {})\n'],
        ['an identifier argument', 'const o = {}\nconst s = tx.style(o)\n'],
        [
            'an output call as a value',
            'const s = tx.style({ padding: tx.className(x) })\n',
        ],
        [
            'tx.props output passed to tx.props',
            `${SHEET}export const f = () => tx.props(tx.props(styles.a))\n`,
        ],
        [
            'tx.className output inside a choice',
            `${SHEET}export const f = (c: boolean) => tx.className(c && tx.className(styles.a))\n`,
        ],
    ])('%s', (_name, body) => {
        expect(only(body)).toEqual(['TX1001'])
    })

    test('the diagnostic names the key and the place', () => {
        const analysis = analyze(
            `${FACADE}const v = 'p-1'\nconst s = tx.style({ padding: v })\n`
        )
        expect(problems(analysis)).toEqual([
            'TX1001 The key padding takes a class string, a reference such as variable.ref, or an array of them; this value is not static',
        ])
        expect(analysis.diagnostics[0]).toMatchObject({
            key: 'padding',
            location: { file: 'module.tsx', line: 3, column: 31 },
        })
    })
})

describe('TX1002: spread', () => {
    test.each([
        [
            'in a create object',
            'const base = {}\nconst s = tx.create({ ...base })\n',
        ],
        [
            'as a declaration argument',
            'const args = [{}]\nconst s = tx.style(...args)\n',
        ],
        [
            'in a class array',
            "const more = ['p-1']\nconst s = tx.style({ padding: ['m-1', ...more] })\n",
        ],
        [
            'as an output argument',
            `${SHEET}export const f = (list: never[]) => tx.props(...list)\n`,
        ],
    ])('%s', (_name, body) => {
        expect(only(body)).toEqual(['TX1002'])
    })
})

describe('TX1003: a declaration that is not a top-level named const', () => {
    test.each([
        [
            'inside a function',
            "export function C() {\n    const s = tx.style({ padding: 'p-1' })\n    return s\n}\n",
        ],
        [
            'inside an arrow body',
            "export const C = () => tx.style({ padding: 'p-1' })\n",
        ],
        [
            'inside a block',
            "{\n    const s = tx.style({ padding: 'p-1' })\n}\n",
        ],
        [
            'default-exported',
            "export default tx.create({ a: { padding: 'p-1' } })\n",
        ],
        [
            'destructured',
            "const { a } = tx.create({ a: { padding: 'p-1' } })\n",
        ],
        ['bound with let', "let s = tx.style({ padding: 'p-1' })\n"],
        ['bound with var', "var s = tx.style({ padding: 'p-1' })\n"],
        ['a bare expression statement', "tx.style({ padding: 'p-1' })\n"],
        [
            'inline in an output call',
            "export const c = tx.className(tx.style({ padding: 'p-1' }))\n",
        ],
        [
            'inline in another declaration',
            "const s = tx.create({ a: tx.style({ padding: 'p-1' }) })\n",
        ],
    ])('%s', (_name, body) => {
        expect(only(body)).toEqual(['TX1003'])
    })

    test('the message names the fix', () => {
        expect(
            problems(
                analyze(
                    `${FACADE}export const c = tx.className(tx.style({ padding: 'p-1' }))\n`
                )
            )
        ).toEqual([
            'TX1003 tx.style() is declared as a top-level const and passed by name, not written inline',
        ])
    })
})

describe('TX1004: a computed name', () => {
    test.each([
        [
            'a computed style key',
            "const k = 'padding'\nconst s = tx.style({ [k]: 'p-1' })\n",
        ],
        [
            'a computed variant key',
            "const s = tx.style({ ['$hover']: { padding: 'p-1' } })\n",
        ],
        ['a numeric key', "const s = tx.style({ 0: 'p-1' })\n"],
        [
            'a computed create member',
            "const n = 'a'\nconst s = tx.create({ [n]: { padding: 'p-1' } })\n",
        ],
        ['tx["style"]', "const s = tx['style']({ padding: 'p-1' })\n"],
    ])('%s', (_name, body) => {
        expect(only(body)).toEqual(['TX1004'])
    })
})

describe('TX1006: the facade used other than tx.<method>(...)', () => {
    test.each([
        ['a default import', "import tx2 from '@tailwind-x/core'\n"],
        ['a namespace import', "import * as all from '@tailwind-x/core'\n"],
        ['re-exported by name', 'export { tx }\n'],
        [
            're-exported from the facade',
            "export { tx as facade } from '@tailwind-x/core'\n",
        ],
        ['re-exported with export *', "export * from '@tailwind-x/core'\n"],
        ['a method extracted', 'const s = tx.style\n'],
        ['destructured', 'const { style } = tx\n'],
        ['passed as a value', 'register(tx)\n'],
        ['called itself', 'tx({})\n'],
        ['an optional call', 'const s = tx.style?.({})\n'],
        ['an unknown method', 'const s = tx.styles({})\n'],
        [
            'a second facade specifier',
            "import { tx as other } from '@tailwind-x/core/entries/b'\n",
        ],
    ])('%s', (_name, body) => {
        expect(only(body)).toEqual(['TX1006'])
    })

    test('an unknown method suggests the nearest one', () => {
        expect(
            analyze(`${FACADE}const s = tx.styel({})\n`).diagnostics[0]
                ?.suggestedResolution
        ).toBe('Did you mean tx.style?')
    })
})

describe('TX1007: a function call in a declaration', () => {
    test.each([
        ['a helper call', 'const s = tx.style({ padding: pad() })\n'],
        [
            'a helper call in an array',
            "const s = tx.style({ padding: ['p-1', pad()] })\n",
        ],
        ['a tagged template', 'const s = tx.style({ padding: css`p-1` })\n'],
        [
            'a constructor',
            'const s = tx.style({ padding: new String("p-1") })\n',
        ],
        ['a call as the whole argument', 'const s = tx.create(build())\n'],
    ])('%s', (_name, body) => {
        expect(only(body)).toEqual(['TX1007'])
    })
})

describe('TX1504: unsupported syntax', () => {
    test.each([
        [
            'a getter',
            "const s = tx.style({ get padding() { return 'p-1' } })\n",
        ],
        ['a setter', 'const s = tx.style({ set padding(v: string) {} })\n'],
        ['a method shorthand', 'const s = tx.create({ a() { return {} } })\n'],
        [
            'a whole sheet passed to tx.props',
            `${SHEET}export const f = () => tx.props(styles)\n`,
        ],
        [
            'a sheet through an alias',
            `${SHEET}const all = styles\nexport const f = () => tx.className(all)\n`,
        ],
        [
            'a sheet in a runtime choice',
            `${SHEET}export const f = (c: boolean) => tx.compose(c ? styles : null)\n`,
        ],
    ])('%s', (_name, body) => {
        expect(only(body)).toEqual(['TX1504'])
    })

    test('a syntax error: one TX1504 per issue, nothing else read', () => {
        const analysis = analyze(
            `${FACADE}const s = tx.style({ padding: 'p-1' )\n`
        )
        expect(codes(analysis)).toEqual(['TX1504'])
        expect(
            analysis.diagnostics[0]?.message.startsWith('Syntax error: ')
        ).toBe(true)
        expect(analysis.calls).toEqual([])
        expect(analysis.facade).toBeNull()
    })
})

describe('rejected calls', () => {
    test('are owned but not read; independent problems are all reported in source order', () => {
        const text = `${FACADE}export function C() {
    const inner = tx.style({ padding: 'p-1' })
    return inner
}
const ok = tx.style({ padding: v, margin: ['m-1', pad()] })
const later = tx.nope('@acme/ui', 'uiTokens')
`
        const analysis = analyze(text)
        expect(placed(text.slice(FACADE.length))).toEqual([
            'TX1003 @3:19',
            'TX1001 @6:32',
            'TX1007 @6:51',
            'TX1006 @7:15',
        ])
        expect(analysis.calls.map((call) => call.declaration)).toEqual(['ok'])
        expect(analysis.owned).toHaveLength(3)
    })
})
