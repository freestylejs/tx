/**
 * The configuration policies admission enforces (configuration reference `strict`, `dynamicValues`):
 * `strict.disableArbitraryLiteral` makes a class string that the host's parse gives a bracketed property, value or
 * modifier TX1208 at the value, with `tx.css.raw()` as the escape; `dynamicValues.mode: "forbid"` makes each
 * `tx.css.variable()` TX1305 at the call. Without either policy nothing changes. The classification here is a double of
 * the host's `candidateForms` answer; the live tier proves Tailwind's own (`session/src/__tests__/config_policies_live`).
 */
import assert from 'node:assert/strict'
import type { ArbitraryKind } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import type { ArbitraryLiterals } from '../facts.ts'
import { declarationCells } from '@tailwind-x/model'
import { type CompileOptions, compileSources } from './support/sources.ts'

const cellsOf = (property: string): readonly string[] =>
    declarationCells({ property, link: false })

const FACTS = {
    'p-4': { key: 'padding', cells: cellsOf('padding') },
    'p-[1rem]': { key: 'padding', cells: cellsOf('padding') },
    '[padding:3px]': { key: 'padding', cells: cellsOf('padding') },
    'bg-red-500/[0.3]': {
        key: 'backgroundColor',
        cells: cellsOf('backgroundColor'),
    },
    'w-(*)': { key: 'width', cells: cellsOf('width') },
} as const

/** The double of the host's parse: each candidate the compile may ask about, and what it records being asked. */
class Parse implements ArbitraryLiterals {
    readonly asked: string[] = []
    readonly #kinds: Readonly<Record<string, readonly ArbitraryKind[]>>

    constructor(kinds: Readonly<Record<string, readonly ArbitraryKind[]>>) {
        this.#kinds = kinds
    }

    kinds(candidate: string): readonly ArbitraryKind[] | undefined {
        this.asked.push(candidate)
        return this.#kinds[candidate]
    }
}

const PARSE = {
    'p-4': [],
    'p-[1rem]': ['value'],
    'md:p-[1rem]': ['value'],
    '[padding:3px]': ['property'],
    'bg-red-500/[0.3]': ['modifier'],
} as const

const STYLE = `import { tx } from '@tailwind-x/core'
const a = tx.style({ padding: 'p-4' })
const b = tx.style({ padding: 'p-[1rem]' })
const c = tx.style({ $md: { padding: 'p-[1rem]' } })
const d = tx.style({ padding: '[padding:3px]', backgroundColor: 'bg-red-500/[0.3]' })
const e = tx.style({ padding: tx.css.raw('p-[1rem]') })
export const all = [a, b, c, d, e].map((s) => tx.className(s))
`

const located = (options: CompileOptions) =>
    compileSources({ 'a.ts': STYLE }, FACTS, options).program.diagnostics.map(
        (diagnostic) =>
            `${diagnostic.code} ${diagnostic.location!.line}:${diagnostic.location!.column} ${diagnostic.candidate ?? ''}`
    )

describe('strict.disableArbitraryLiteral', () => {
    test('off (the default): every arbitrary literal compiles', () => {
        assert.deepEqual(located({}), [])
    })

    test('on: each bracketed value, property and modifier is TX1208 at its value; tx.css.raw() and plain classes pass', () => {
        const parse = new Parse(PARSE)
        assert.deepEqual(located({ arbitrary: parse }), [
            'TX1208 3:32 p-[1rem]',
            'TX1208 4:39 md:p-[1rem]',
            'TX1208 5:32 [padding:3px]',
            'TX1208 5:66 bg-red-500/[0.3]',
        ])
        // The raw escape is never asked about: it is no class string.
        assert.equal(
            parse.asked.filter((candidate) => candidate === 'p-[1rem]').length,
            1
        )
    })

    test('on: a class the parse gives no answer is left to its facts', () => {
        const { codes } = compileSources(
            {
                'a.ts': `import { tx } from '@tailwind-x/core'\nconst s = tx.style({ padding: 'p-[1rem]' })\nexport const c = tx.className(s)\n`,
            },
            FACTS,
            { arbitrary: new Parse({}) }
        )
        assert.deepEqual(codes, [])
    })
})

describe('dynamicValues.mode', () => {
    const VARIABLE = `import { tx } from '@tailwind-x/core'
const progress = tx.css.variable('width', { name: 'progress' })
const bar = tx.style({ width: progress.ref })
export const view = (n: number) => tx.props(bar, progress.set(n))
`

    test('css-variable (the default): a variable compiles', () => {
        assert.deepEqual(compileSources({ 'a.ts': VARIABLE }, FACTS).codes, [])
        assert.deepEqual(
            compileSources({ 'a.ts': VARIABLE }, FACTS, {
                dynamicValues: 'css-variable',
            }).codes,
            []
        )
    })

    test('forbid: each tx.css.variable() is TX1305 at its call', () => {
        const { program } = compileSources({ 'a.ts': VARIABLE }, FACTS, {
            dynamicValues: 'forbid',
        })
        assert.deepEqual(
            program.diagnostics.map(
                (diagnostic) =>
                    `${diagnostic.code} ${diagnostic.location!.line}:${diagnostic.location!.column}`
            ),
            ['TX1305 2:18']
        )
        assert.match(program.diagnostics[0]!.message, /forbid/u)
    })
})
