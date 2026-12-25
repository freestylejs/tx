import { tx } from '@tailwind-x/core'

// Each case pairs TX authoring with the raw Tailwind classes that must render identically (testkit
// `CONFLUENCE_CASES`). `{{p}}` is the theme prefix, written as Tailwind spells it (`tw:`), or nothing.
const childSpan = tx.condition('[&>span]')
const themeX = tx.condition('theme-x')

export const cases = tx.create({
    important: { padding: '{{p}}p-4!' },
    arbitraryValue: { backgroundColor: '{{p}}bg-[#123456]' },
    arbitraryModifier: { backgroundColor: '{{p}}bg-red-500/[37%]' },
    arbitraryVariant: { [childSpan]: { color: '{{p}}text-red-600' } },
    compound: { $md: { $hover: { backgroundColor: '{{p}}bg-blue-600' } } },
    customVariant: { [themeX]: { textDecorationLine: '{{p}}underline' } },
    dynamicBase: { padding: '{{p}}p-2', color: '{{p}}text-red-600' },
    dynamicOverride: { padding: '{{p}}p-6' },
    // Tailwind 4.0 also parses these as functional utilities with no CSS.
    overlap: {
        borderRadius: '{{p}}rounded-full',
        transitionProperty: '{{p}}transition-colors',
    },
})
