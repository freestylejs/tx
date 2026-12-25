/**
 * `tx.createTheme()` and `tx.createThemeOverride()` (tokens-and-themes guide §§ "Complete Theme Families" to
 * "Structured values", "Theme application"; public-api §4.1, §4.2, §9): values objects, builders and module
 * `const` objects read to `ThemeValues` with ranges; every leaf form and helper to its `ThemeScalar`; each shape error at
 * its range, the leaf `invalid`.
 */
import { describe, expect, test } from 'vitest'
import type {
    ThemeScalar,
    ThemeValue,
    ThemeValues,
    TreeEntry,
    TxCall,
} from '../analysis/module_analysis.ts'
import {
    analyze,
    callOf,
    codes,
    FACADE,
    slice,
} from '../analysis/__tests__/support.ts'

const TOKENS = `${FACADE}import { brandColor } from './brand'
const tokens = tx.defineTokens({ color: { surface: tx.token(), accent: tx.token() } })
`

/** The value at a dotted path of a values object. */
function at(values: ThemeValues, path: string): ThemeValue {
    let current: ThemeValue = values
    for (const name of path.split('.')) {
        if (current.kind !== 'values') throw new Error(`${name}: not a group`)
        const entry: TreeEntry<ThemeValue> | undefined = current.entries.find(
            (item) => item.name.value === name
        )
        if (!entry) throw new Error(`no ${name} in ${path}`)
        current = entry.value
    }
    return current
}

/** A compact view of a scalar or value, for comparing whole leaves. */
function view(value: ThemeValue | ThemeScalar): unknown {
    switch (value.kind) {
        case 'literal':
            return value.value
        case 'token':
            return `t.${value.path.join('.')}`
        case 'native':
            return `native ${value.namespace.value} ${value.name.value}`
        case 'ref':
            return `ref ${value.ref.kind}`
        case 'pair':
            return [view(value.light), view(value.dark)]
        case 'cssValue':
            return { quasis: value.quasis, refs: value.refs.map(view) }
        case 'shadow':
            return { shadow: value.layers.map((layer) => layer.value) }
        case 'cubicBezier':
            return { cubicBezier: value.args }
        case 'family':
            return { family: value.fonts.map((font) => font.value) }
        case 'animation':
            return {
                value: value.value.value,
                keyframes: value.keyframes.map((step) => [
                    step.selector.value,
                    step.declarations.map(
                        (item) => `${item.property.value}: ${item.value.value}`
                    ),
                ]),
            }
        case 'values':
            return Object.fromEntries(
                value.entries.map((entry) => [
                    entry.name.value,
                    view(entry.value),
                ])
            )
        case 'invalid':
            return 'invalid'
    }
}

function theme(analysis: ReturnType<typeof analyze>) {
    const call = analysis.calls.find((item) => item.method === 'createTheme')
    if (call?.method !== 'createTheme') throw new Error('no createTheme')
    return call
}

describe('tx.createTheme()', () => {
    test('an object literal: literals, a [light, dark] pair, a reference, numbers and number keys, options', () => {
        const text = `${TOKENS}export const appTheme = tx.createTheme(tokens, {
    color: { surface: ['#ffffff', \`#111318\`], accent: brandColor },
    spacing: { 4: '1rem', 0.5: 2 },
    tracking: { tight: -0.02 },
}, { defaultMode: 'system', root: true })
`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const call = theme(analysis)
        expect(call.declaration).toBe('appTheme')
        expect(call.contract).toMatchObject({ kind: 'local', name: 'tokens' })
        expect(call.builder).toBeNull()
        expect(call.defaultMode?.value).toBe('system')
        expect(slice(text, call.defaultMode!.range)).toBe('system')
        expect(call.root).toBe(true)
        expect(view(call.values!)).toEqual({
            color: { surface: ['#ffffff', '#111318'], accent: 'ref import' },
            spacing: { '4': '1rem', '0.5': 2 },
            tracking: { tight: -0.02 },
        })
        const surface = at(call.values!, 'color.surface')
        expect(slice(text, surface.range)).toBe("['#ffffff', `#111318`]")
        expect(slice(text, at(call.values!, 'tracking.tight').range)).toBe(
            '-0.02'
        )
        // The helpers and the call are one owned range.
        expect(analysis.owned).toHaveLength(2)
    })

    test('a builder: token paths with element access, native primitives, cssValue; block body with one return', () => {
        const text = `${TOKENS}export const appTheme = tx.createTheme(tokens, (t) => {
    return {
        color: {
            surface: t.color.palette.brand[500],
            accent: [t.native.color('zinc-200'), t.native.color("zinc-800")],
        },
        spacing: { gap: tx.css.cssValue\`calc(\${t.spacing.base} * 2)\` },
    }
})
`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const call = theme(analysis)
        expect(call.builder).toBe('t')
        expect(view(call.values!)).toEqual({
            color: {
                surface: 't.color.palette.brand.500',
                accent: ['native color zinc-200', 'native color zinc-800'],
            },
            spacing: {
                gap: { quasis: ['calc(', ' * 2)'], refs: ['t.spacing.base'] },
            },
        })
        const accent = at(call.values!, 'color.accent')
        if (accent.kind !== 'pair' || accent.light.kind !== 'native')
            throw new Error('not a native pair')
        expect(slice(text, accent.light.namespace.range)).toBe('color')
        expect(slice(text, accent.light.name.range)).toBe('zinc-200')
        expect(slice(text, accent.light.range)).toBe(
            "t.native.color('zinc-200')"
        )
    })

    test('a module const object of this file, and every structured helper', () => {
        const text = `${TOKENS}const values = {
    font: { sans: { family: ['Inter', 'ui-sans-serif'] } },
    shadow: { panel: tx.css.shadow(['0 1px 3px rgb(0 0 0 / 0.08)', '0 1px 2px rgb(0 0 0 / 0.04)']) },
    ease: { emphasized: tx.css.cubicBezier(0.2, 0, -0.5, 1) },
    animate: {
        fade: tx.css.animation({
            value: 'fade 200ms ease-out',
            keyframes: { from: { opacity: 0 }, '50%': { opacity: '0.5' }, to: { opacity: 1 } },
        }),
    },
}
export const appTheme = tx.createTheme(tokens, values)
`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const call = theme(analysis)
        expect(view(call.values!)).toEqual({
            font: { sans: { family: ['Inter', 'ui-sans-serif'] } },
            shadow: {
                panel: {
                    shadow: [
                        '0 1px 3px rgb(0 0 0 / 0.08)',
                        '0 1px 2px rgb(0 0 0 / 0.04)',
                    ],
                },
            },
            ease: { emphasized: { cubicBezier: [0.2, 0, -0.5, 1] } },
            animate: {
                fade: {
                    value: 'fade 200ms ease-out',
                    keyframes: [
                        ['from', ['opacity: 0']],
                        ['50%', ['opacity: 0.5']],
                        ['to', ['opacity: 1']],
                    ],
                },
            },
        })
        const fade = at(call.values!, 'animate.fade')
        if (fade.kind !== 'animation') throw new Error('not an animation')
        expect(slice(text, fade.keyframes[1]!.selector.range)).toBe('50%')
        expect(
            slice(text, fade.keyframes[0]!.declarations[0]!.value.range)
        ).toBe('0')
        expect(slice(text, call.values!.range)).toMatch(/^\{\n {4}font/u)
        // The helpers in the const object are read with it: no stray TX1003.
        expect(analysis.owned.length).toBe(5)
    })

    test.each([
        ['one element', "color: { surface: ['#fff'] }", 'TX1255', "['#fff']"],
        [
            'three elements',
            "color: { surface: ['#fff', '#000', '#111'] }",
            'TX1255',
            "['#fff', '#000', '#111']",
        ],
        [
            'a nested array',
            "color: { surface: [['#fff'], '#000'] }",
            'TX1255',
            "['#fff']",
        ],
        [
            'a group in a pair',
            "color: { surface: [{ a: '#fff' }, '#000'] }",
            'TX1001',
            "{ a: '#fff' }",
        ],
        [
            'a non-static value',
            'color: { surface: Math.random() > 0.5 ? "a" : "b" }',
            'TX1001',
            'Math.random() > 0.5 ? "a" : "b"',
        ],
        [
            'a function call',
            "color: { surface: pick('#fff') }",
            'TX1007',
            "pick('#fff')",
        ],
        [
            'a computed name',
            "color: { [name]: '#fff' }",
            'TX1004',
            "[name]: '#fff'",
        ],
        [
            'an empty shadow',
            'shadow: { panel: tx.css.shadow([]) }',
            'TX1261',
            'tx.css.shadow([])',
        ],
        [
            'a shadow layer that is no literal',
            'shadow: { panel: tx.css.shadow([layer]) }',
            'TX1001',
            'layer',
        ],
        [
            'three bezier numbers',
            'ease: { a: tx.css.cubicBezier(0, 0, 1) }',
            'TX1261',
            'tx.css.cubicBezier(0, 0, 1)',
        ],
        [
            'an animation without keyframes',
            "animate: { a: tx.css.animation({ value: 'x 1s' }) }",
            'TX1262',
            "tx.css.animation({ value: 'x 1s' })",
        ],
        [
            'an animation option',
            "animate: { a: tx.css.animation({ value: 'x 1s', keyframes: {}, delay: 1 }) }",
            'TX1262',
            'delay',
        ],
        [
            'a keyframe value that is not static',
            "animate: { a: tx.css.animation({ value: 'x 1s', keyframes: { from: { opacity: o } } }) }",
            'TX1262',
            'o',
        ],
        [
            'cssValue called',
            'spacing: { a: tx.css.cssValue("1rem") }',
            'TX1001',
            'tx.css.cssValue("1rem")',
        ],
        [
            'tx.token() as a value',
            'color: { surface: tx.token() }',
            'TX1001',
            'tx.token()',
        ],
    ])('%s: one diagnostic at its range', (_name, body, code, range) => {
        const text = `${TOKENS}declare const name: string, layer: string, o: string\ndeclare function pick(value: string): string\nexport const appTheme = tx.createTheme(tokens, { ${body} })\n`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([code])
        expect(
            slice(
                text,
                analysis.diagnostics[0]!.details!.range as [number, number]
            )
        ).toBe(range)
        expect(theme(analysis).values).not.toBeNull()
    })

    test('a reported pair is an invalid leaf; its siblings are read', () => {
        const text = `${TOKENS}export const appTheme = tx.createTheme(tokens, { color: { surface: ['#fff'], accent: '#000' } })\n`
        const call = theme(analyze(text))
        expect(view(call.values!)).toEqual({
            color: { surface: 'invalid', accent: '#000' },
        })
    })

    test.each([
        ['an async builder', 'async (t) => ({})', 'TX1007'],
        ['a builder with two parameters', '(t, u) => ({})', 'TX1007'],
        [
            'a builder with a destructured parameter',
            '({ color }) => ({})',
            'TX1007',
        ],
        [
            'a builder with statements',
            '(t) => { const a = 1; return {} }',
            'TX1007',
        ],
        ['a function expression', 'function (t) { return {} }', 'TX1007'],
        ['values imported from another module', 'brandColor', 'TX1252'],
        ['values that are no object', "'#fff'", 'TX1252'],
    ])('%s is a diagnostic at the values argument', (_name, values, code) => {
        const text = `${TOKENS}export const appTheme = tx.createTheme(tokens, ${values})\n`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([code])
        expect(
            slice(
                text,
                analysis.diagnostics[0]!.details!.range as [number, number]
            )
        ).toBe(values)
        expect(theme(analysis).values).toBeNull()
    })

    test.each([
        [
            'one argument',
            'tx.createTheme(tokens)',
            'TX1252',
            'tx.createTheme(tokens)',
        ],
        [
            'an unknown mode',
            "tx.createTheme(tokens, {}, { defaultMode: 'dim' })",
            'TX1261',
            'dim',
        ],
        [
            'a mode not written as a literal',
            'tx.createTheme(tokens, {}, { defaultMode: mode })',
            'TX1001',
            'mode',
        ],
        [
            'root not a boolean',
            "tx.createTheme(tokens, {}, { root: 'yes' })",
            'TX1001',
            "'yes'",
        ],
        [
            'another option',
            "tx.createTheme(tokens, {}, { selector: ':root' })",
            'TX1001',
            'selector',
        ],
        [
            'options passed by name',
            'tx.createTheme(tokens, {}, options)',
            'TX1001',
            'options',
        ],
    ])('%s', (_name, write, code, range) => {
        const text = `${TOKENS}declare const mode: 'dark', options: object\nexport const appTheme = ${write}\n`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([code])
        expect(
            slice(
                text,
                analysis.diagnostics[0]!.details!.range as [number, number]
            )
        ).toBe(range)
    })

    test('native lookups: bracket access and an incomplete chain are TX1004; a dynamic name is TX1001', () => {
        const run = (value: string) => {
            const text = `${TOKENS}declare const n: string\nexport const appTheme = tx.createTheme(tokens, (t) => ({ color: { surface: ${value} } }))\n`
            const analysis = analyze(text)
            return codes(analysis).map(
                (code, index) =>
                    `${code} ${slice(text, analysis.diagnostics[index]!.details!.range as [number, number])}`
            )
        }
        expect(run("t.native.color['zinc-200']")).toEqual([
            "TX1004 t.native.color['zinc-200']",
        ])
        expect(run('t.native.color')).toEqual(['TX1004 t.native.color'])
        expect(run("t.native['color']('zinc-200')")).toEqual([
            "TX1004 t.native['color']",
        ])
        expect(run('t.native.color(n)')).toEqual(['TX1001 t.native.color(n)'])
        expect(run('t')).toEqual(['TX1004 t'])
        expect(run('t.color[n]')).toEqual(['TX1004 t.color[n]'])
    })

    test('cssValue interpolates token references only', () => {
        const text = `${TOKENS}export const appTheme = tx.createTheme(tokens, (t) => ({ spacing: { a: tx.css.cssValue\`calc(\${t.native.spacing('4')} * 2)\` } }))\n`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual(['TX1001'])
    })

    test('a shadowed builder name is not a token path', () => {
        const text = `${TOKENS}const t = tokens\nexport const appTheme = tx.createTheme(tokens, (theme) => ({ color: { surface: t.color.surface, accent: tokens.color[0] } }))\n`
        const call = theme(analyze(text))
        expect(view(call.values!)).toEqual({
            color: { surface: 'ref member', accent: 'ref member' },
        })
    })
})

describe('tx.createThemeOverride()', () => {
    test('the family as a value node, and the tokens that change', () => {
        const text = `${TOKENS}const appTheme = tx.createTheme(tokens, { color: { surface: '#fff', accent: '#000' } })
export const brandTheme = tx.createThemeOverride(appTheme, {
    color: { accent: ['oklch(0.55 0.24 12)', 'oklch(0.7 0.2 12)'] },
})
`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([])
        const call = callOf(analysis, 2, 'createThemeOverride') as TxCall & {
            method: 'createThemeOverride'
        }
        expect(call.declaration).toBe('brandTheme')
        expect(call.family).toMatchObject({ kind: 'local', name: 'appTheme' })
        expect(view(call.values!)).toEqual({
            color: { accent: ['oklch(0.55 0.24 12)', 'oklch(0.7 0.2 12)'] },
        })
    })

    test.each([
        [
            'one argument',
            'tx.createThemeOverride(appTheme)',
            'TX1252',
            'tx.createThemeOverride(appTheme)',
        ],
        [
            'an empty values object',
            'tx.createThemeOverride(appTheme, {})',
            'TX1252',
            '{}',
        ],
        [
            'a builder',
            'tx.createThemeOverride(appTheme, (t) => ({}))',
            'TX1007',
            '(t) => ({})',
        ],
    ])('%s', (_name, write, code, range) => {
        const text = `${TOKENS}const appTheme = tx.createTheme(tokens, { color: { surface: '#fff', accent: '#000' } })\nexport const brandTheme = ${write}\n`
        const analysis = analyze(text)
        expect(codes(analysis)).toEqual([code])
        expect(
            slice(
                text,
                analysis.diagnostics[0]!.details!.range as [number, number]
            )
        ).toBe(range)
    })
})

describe('placement and stray helpers', () => {
    test('a theme declared in a function is TX1003; a helper in no theme value is TX1003', () => {
        expect(
            codes(
                analyze(
                    `${TOKENS}export function f() {\n    return tx.createTheme(tokens, {})\n}\n`
                )
            )
        ).toEqual(['TX1003'])
        expect(
            codes(
                analyze(
                    `${TOKENS}export const s = tx.css.shadow(['0 1px red'])\n`
                )
            )
        ).toEqual(['TX1003'])
    })

    test('the projection blanks the theme calls and keeps the rest', () => {
        const text = `${TOKENS}export const appTheme = tx.createTheme(tokens, { color: { surface: '#a1b2c3', accent: '#000' } })\nexport const raw = 'text-sm'\n`
        const analysis = analyze(text)
        expect(analysis.projection).not.toContain('#a1b2c3')
        expect(analysis.projection).toContain("'text-sm'")
        expect(analysis.projection).toHaveLength(text.length)
    })
})
