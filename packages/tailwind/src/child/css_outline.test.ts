/** The stylesheet outline the theme checks read: `@theme` declarations and `@custom-variant` names. */
import { describe, expect, test } from 'vitest'
import { cssOutline } from './css_outline.ts'

describe('cssOutline', () => {
    test('the variables of every @theme block, with options, at their line and column', () => {
        const outline = cssOutline(
            [
                '@import "tailwindcss";',
                '@theme {',
                '  --color-brand: oklch(0.6 0.2 260);',
                '  --spacing-x: 1rem; --radius-card: 8px',
                '}',
                '@theme inline reference { --font-display: "Inter"; }',
            ].join('\n')
        )
        expect(outline.themeVariables).toEqual([
            { name: '--color-brand', line: 3, column: 3 },
            { name: '--spacing-x', line: 4, column: 3 },
            { name: '--radius-card', line: 4, column: 22 },
            { name: '--font-display', line: 6, column: 27 },
        ])
    })

    test('nested blocks, values, comments and strings name no variable', () => {
        const outline = cssOutline(
            [
                '/* @theme { --color-commented: red; } */',
                '.card { --color-local: red; content: "@theme { --color-string: x }"; }',
                '@theme {',
                '  --animate-wiggle: wiggle 1s infinite;',
                '  @keyframes wiggle { 50% { --color-keyframe: red; } }',
                '  --shadow-x: 0 0 0 var(--color-brand);',
                '}',
                '@media (width >= 40rem) { @theme { --color-media: red; } }',
            ].join('\n')
        )
        expect(outline.themeVariables.map(({ name }) => name)).toEqual([
            '--animate-wiggle',
            '--shadow-x',
        ])
    })

    test('@custom-variant names at the @; a block form and a selector form', () => {
        const outline = cssOutline(
            [
                '@custom-variant dark (&:where(.dark, .dark *));',
                '@custom-variant theme-midnight {',
                '  &:where([data-theme="midnight"] *) { @slot; }',
                '}',
            ].join('\n')
        )
        expect(outline.customVariants).toEqual([
            { name: 'dark', line: 1, column: 1 },
            { name: 'theme-midnight', line: 2, column: 1 },
        ])
        expect(outline.themeVariables).toEqual([])
    })
})
