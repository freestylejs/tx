/**
 * Conditions (styling guide "Variants"): `tx.condition()` declares one variant segment, used as a computed key; source
 * nesting order is the variant path order (`hover:[&>svg]:` is not `[&>svg]:hover:`). Real sources through the
 * frontend, then the compiler, with a fact table standing for the host.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { compileSources } from './support/sources.ts'

const FACTS = {
    'opacity-80': { key: 'opacity', cells: ['opacity'] },
    'p-2': { key: 'padding', cells: ['paddingTop', 'paddingBottom'] },
} as const

const compile = (sources: Readonly<Record<string, string>>) =>
    compileSources(sources, FACTS)

const SVG = `import { tx } from '@tailwind-x/core'
const childSvg = tx.condition('[&>svg]')
`

describe('tx.condition: one variant segment as a computed key', () => {
    test('the segment nests where it is written, and the prefetch asks for the composed class', () => {
        const { codes, prefetched, out } = compile({
            'a.ts': `${SVG}const icon = tx.style({ $hover: { [childSvg]: { opacity: 'opacity-80' } } })
export const out = tx.className(icon)
`,
        })
        assert.deepEqual(codes, [])
        assert.ok(prefetched.includes('hover:[&>svg]:opacity-80'))
        assert.match(out('a.ts'), /out = "hover:\[&>svg\]:opacity-80"/u)
        assert.doesNotMatch(out('a.ts'), /\btx\./u)
    })

    test('source nesting order is kept: [&>svg] outside hover is another path', () => {
        const { codes, out } = compile({
            'a.ts': `${SVG}const icon = tx.style({ [childSvg]: { $hover: { opacity: 'opacity-80' } } })
export const out = tx.className(icon)
`,
        })
        assert.deepEqual(codes, [])
        assert.match(out('a.ts'), /out = "\[&>svg\]:hover:opacity-80"/u)
    })

    test('an imported condition, and one read through a member of a namespace import', () => {
        const { codes, out } = compile({
            'conditions.ts': `${SVG}export { childSvg }
`,
            'a.ts': `import { tx } from '@tailwind-x/core'
import { childSvg } from './conditions.ts'
import * as c from './conditions.ts'
const one = tx.style({ [childSvg]: { opacity: 'opacity-80' } })
const two = tx.style({ $md: { [c.childSvg]: { padding: 'p-2' } } })
export const out = tx.className(one, two)
`,
        })
        assert.deepEqual(codes, [])
        assert.match(
            out('a.ts'),
            /out = "\[&>svg\]:opacity-80 md:\[&>svg\]:p-2"/u
        )
    })

    test('a colon inside brackets belongs to the segment', () => {
        const { codes, out } = compile({
            'a.ts': `import { tx } from '@tailwind-x/core'
const hovered = tx.condition('[&:hover>svg]')
const s = tx.style({ [hovered]: { opacity: 'opacity-80' } })
export const out = tx.className(s)
`,
        })
        assert.deepEqual(codes, [])
        assert.match(out('a.ts'), /out = "\[&:hover>svg\]:opacity-80"/u)
    })

    test('TX1102: an empty segment, several segments, several arguments, a spread', () => {
        const { codes, out } = compile({
            'a.ts': `import { tx } from '@tailwind-x/core'
const both = tx.condition('md:hover')
const none = tx.condition('')
const two = tx.condition('[&>svg]', 'hover')
const args = ['hover'] as const
const spread = tx.condition(...args)
const s = tx.style({ [both]: { opacity: 'opacity-80' }, padding: 'p-2' })
export const out = tx.className(s)
`,
        })
        assert.deepEqual(codes, ['TX1102', 'TX1102', 'TX1102', 'TX1102'])
        // A refused condition contributes nothing; the rest of the style still builds.
        assert.match(out('a.ts'), /out = "p-2"/u)
    })

    test('TX1107: whitespace in a condition segment fails closed and suggests _ for spaces', () => {
        const { codes, program, out } = compile({
            'a.ts': `import { tx } from '@tailwind-x/core'
const bad = tx.condition('[& .prop-token::after]')
const good = tx.condition('[&_.prop-token::after]')
const s = tx.style({
    [bad]: { opacity: 'opacity-80' },
    [good]: { padding: 'p-2' },
})
export const out = tx.className(s)
`,
        })
        assert.deepEqual(codes, ['TX1107'])
        assert.match(
            program.diagnostics[0]?.message ?? '',
            /\[& \.prop-token::after\].*\[&_\.prop-token::after\]/u
        )
        assert.match(out('a.ts'), /out = "\[&_\.prop-token::after\]:p-2"/u)
    })

    test('a computed key that names no tx.condition() is TX1004; a condition is no style (TX1006)', () => {
        const { codes } = compile({
            'a.ts': `import { tx } from '@tailwind-x/core'
const childSvg = tx.condition('[&>svg]')
const key = 'padding'
const handle = tx.style({ padding: 'p-2' })
const s = tx.style({ [key]: { opacity: 'opacity-80' }, [handle]: { padding: 'p-2' } })
export const out = tx.className(s, childSvg)
`,
        })
        assert.deepEqual(codes, ['TX1004', 'TX1004', 'TX1006'])
    })

    test('a condition is a top-level const: written inline it is TX1003, and its computed key TX1004', () => {
        const { codes } = compile({
            'a.ts': `import { tx } from '@tailwind-x/core'
const s = tx.style({ [tx.condition('[&>svg]')]: { opacity: 'opacity-80' } })
export const out = tx.className(s)
`,
        })
        assert.deepEqual([...codes].sort(), ['TX1003', 'TX1004'])
    })
})
