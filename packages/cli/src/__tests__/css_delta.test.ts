/**
 * The precompiled CSS delta over Tailwind's own builds, recorded from both edges
 * (`precompiled_css_record.test.ts`): the foundation plus a module's delta holds exactly the module build's
 * declarations, each in its cascade context; root layers the module declares early are promoted into the foundation;
 * a module utility that Tailwind orders before an authored foundation rule, a changed or a dropped foundation node is
 * `NonAdditiveCss` (TX1905).
 */
import { type ChildNode, parse } from 'postcss'
import { describe, expect, test } from 'vitest'
import {
    CssDelta,
    identityOf,
    NonAdditiveCss,
} from '../package/precompiled/css_delta.ts'
import { RECORDED_EDGES, recorded } from './support/tailwind_css.ts'

const delta = new CssDelta((css) => parse(css))

/** Every declaration with its cascade context (its ancestors' identities): what a stylesheet applies, as a set. */
function applied(...sheets: readonly string[]): string[] {
    const out = new Set<string>()
    for (const css of sheets)
        parse(css).walkDecls((declaration) => {
            const context: string[] = []
            for (
                let node = declaration.parent;
                node && node.type !== 'root';
                node = node.parent
            )
                context.unshift(identityOf(node as ChildNode))
            out.add(
                `${context.join(' > ')} | ${declaration.prop}: ${declaration.value.replace(/\s+/gu, ' ')}`
            )
        })
    return [...out].sort()
}

/** The order of root cascade layers a stylesheet declares. */
function layerOrder(css: string): string[] {
    const order: string[] = []
    parse(css).each((node) => {
        if (node.type !== 'atrule' || node.name !== 'layer') return
        for (const name of node.params.split(',').map((part) => part.trim()))
            if (name && !order.includes(name)) order.push(name)
    })
    return order
}

for (const edge of RECORDED_EDGES)
    describe(`the CSS delta on Tailwind ${edge}`, () => {
        test('foundation plus delta applies exactly what the module build applies, in its layer order', () => {
            const foundation = recorded(edge, 'foundation')
            const module = recorded(edge, 'module')
            const first = delta.subtract(foundation, module)
            const promoted = delta.promote(foundation, first.promotions)
            const { css, promotions } = delta.subtract(promoted, module)
            expect(promotions).toEqual([])
            expect(applied(promoted, css)).toEqual(applied(module))
            expect(layerOrder(`${promoted}\n${css}`)).toEqual(
                layerOrder(module)
            )
            expect(css).toMatch(/\.p-6/u)
            expect(css).toMatch(/@property --tw-shadow\b/u)
            expect(css).not.toMatch(/box-sizing/u)
            expect(css).not.toMatch(/tailwindcss v4/u)
        })

        test("a module's theme variables join the theme layer; a custom @theme value too", () => {
            const { css } = delta.subtract(
                recorded(edge, 'theme-foundation'),
                recorded(edge, 'theme-module')
            )
            expect(css).toMatch(/\.bg-brand/u)
            expect(applied(recorded(edge, 'theme-foundation'), css)).toEqual(
                applied(recorded(edge, 'theme-module'))
            )
        })

        test('a module that adds nothing has an empty delta', () => {
            const foundation = recorded(edge, 'foundation')
            expect(delta.subtract(foundation, foundation)).toEqual({
                css: '',
                promotions: [],
            })
        })

        test('a module utility Tailwind orders before an authored foundation utility is TX1905 (reordered)', () => {
            let error: unknown = null
            try {
                delta.subtract(
                    recorded(edge, 'authored-foundation'),
                    recorded(edge, 'authored-module')
                )
            } catch (caught) {
                error = caught
            }
            expect(error).toBeInstanceOf(NonAdditiveCss)
            expect((error as NonAdditiveCss).reason).toBe('reordered')
            expect((error as NonAdditiveCss).node).toMatch(/p-6/u)
        })
    })

test('Tailwind 4.3.5 declares the properties layer first: the foundation is given it, in that place', () => {
    const foundation = recorded('4.3.5', 'foundation')
    const { promotions } = delta.subtract(
        foundation,
        recorded('4.3.5', 'module')
    )
    expect(promotions).toEqual([
        {
            layers: 'properties',
            before: '@layer theme, base, components, utilities',
        },
    ])
    expect(
        layerOrder(delta.promote(foundation, promotions)).slice(0, 2)
    ).toEqual(['properties', 'theme'])
})

describe('synthetic cases', () => {
    test('a changed foundation declaration is TX1905 (changed)', () => {
        expect(() =>
            delta.subtract(
                '@layer base { a { color: red; } }',
                '@layer base { a { color: blue; } }'
            )
        ).toThrow(expect.objectContaining({ reason: 'changed' }))
    })

    test('a dropped foundation rule is TX1905 (removed)', () => {
        expect(() =>
            delta.subtract(
                '@layer base { a { color: red; } b { color: red; } }',
                '@layer base { b { color: red; } }'
            )
        ).toThrow(expect.objectContaining({ reason: 'removed' }))
    })

    test('a declaration added before a later one of the same rule is TX1905 unless it is a custom property', () => {
        expect(() =>
            delta.subtract(
                'a { padding-top: 1px; }',
                'a { padding: 0; padding-top: 1px; }'
            )
        ).toThrow(expect.objectContaining({ reason: 'reordered' }))
        expect(
            delta.subtract(
                'a { padding-top: 1px; }',
                'a { --x: 0; padding-top: 1px; }'
            ).css
        ).toBe('a { --x: 0; }\n')
    })

    test('an unlayered rule added before an unlayered foundation rule is TX1905; after layers it moves freely', () => {
        expect(() =>
            delta.subtract(
                'b { color: red; }',
                'a { color: blue; } b { color: red; }'
            )
        ).toThrow(NonAdditiveCss)
        expect(
            delta.subtract(
                '@layer x { b { color: red; } }',
                'a { color: blue; } @layer x { b { color: red; } }'
            ).css
        ).toBe('a { color: blue; }\n')
    })
})
