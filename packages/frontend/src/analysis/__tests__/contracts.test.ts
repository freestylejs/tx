/**
 * Style Contracts (styling guide "Style Contracts"): `tx.defineStyleContract(name, { keys })`, and the `style`
 * uses of module bindings. A receiver may be imported, so the frontend cannot know it is a contract: a top-level
 * `const value = receiver.style({...})` is a call with its style's diagnostics held back, and every other `style` use is
 * a contract use the compiler judges.
 */
import { describe, expect, test } from 'vitest'
import { analyze, callOf, codes, FACADE } from './support.ts'

describe('tx.defineStyleContract()', () => {
    test('the name and the keys as written', () => {
        const analysis = analyze(
            `${FACADE}export const card = tx.defineStyleContract('Card.xstyle', { keys: ['color', 'padding'] })\n`
        )
        expect(codes(analysis)).toEqual([])
        const call = callOf(analysis, 0, 'defineStyleContract')
        expect(call.declaration).toBe('card')
        expect(call.name?.value).toBe('Card.xstyle')
        expect(call.keys?.map((key) => key.value)).toEqual(['color', 'padding'])
    })

    test.each([
        [
            'families, the old option',
            "tx.defineStyleContract('C', { families: ['color'] })",
        ],
        [
            'another option',
            "tx.defineStyleContract('C', { keys: ['color'], strict: true })",
        ],
        ['no keys', "tx.defineStyleContract('C', { keys: [] })"],
        [
            'a key that is not a literal',
            "tx.defineStyleContract('C', { keys: [key] })",
        ],
        [
            'a name that is not a literal',
            "tx.defineStyleContract(key, { keys: ['color'] })",
        ],
    ])('%s is TX1001', (_name, call) => {
        expect(
            codes(
                analyze(
                    `${FACADE}declare const key: string\nexport const c = ${call}\n`
                )
            )
        ).toEqual(['TX1001'])
    })

    test('declared inside a function it is TX1003', () => {
        expect(
            codes(
                analyze(
                    `${FACADE}export function f() {\n    return tx.defineStyleContract('C', { keys: ['color'] })\n}\n`
                )
            )
        ).toEqual(['TX1003'])
    })
})

describe('contract.style()', () => {
    test('a top-level const value is a call; its style object’s problems are held back', () => {
        const analysis = analyze(
            `import { inputXstyle } from './input'\nexport const wrong = inputXstyle.style({ colour: 'text-white' })\n`
        )
        expect(codes(analysis)).toEqual([])
        const call = callOf(analysis, 0, 'contractStyle')
        expect(call.declaration).toBe('wrong')
        expect(call.contract.kind).toBe('import')
        expect(call.problems.map((problem) => problem.code)).toEqual([])
        expect(call.style.entries).toHaveLength(1)
    })

    test('every other style use of a module binding is a contract use, with why', () => {
        const analysis = analyze(
            `${FACADE}import { c } from './c'
export const inline = tx.props(c.style({ color: 'text-white' }))
export function View() {
    return c.style({ color: 'text-white' })
}
const { style } = c
export const read = c['style']
export const bare = c.style
`
        )
        expect(analysis.calls.map((call) => call.method)).toEqual(['props'])
        expect(analysis.contractUses.map((use) => use.message)).toEqual([
            'contract.style is declared as a top-level const and passed by name, not written inline',
            'contract.style is declared at the top level of the module, not inside a function',
            'contract.style is not destructured: call contract.style({...}) on the contract',
            'contract.style reads style by element access: call contract.style({...}) directly',
            'contract.style is called where it is written: const value = contract.style({...})',
        ])
    })

    test('a local value with a style property is not a use: its receiver is no static reference', () => {
        const analysis = analyze(
            `export function f(element: HTMLElement) {\n    element.style.color = 'red'\n}\n`
        )
        expect(analysis.contractUses).toEqual([])
    })
})
