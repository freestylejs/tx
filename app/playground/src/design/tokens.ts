import { tx } from '@tailwind-x/core'

// The playground's own design language, authored with tailwind-x: a paper
// canvas, warm neutral chrome, hairline rules and one blue accent.
export const tokens = tx.defineTokens({
    color: {
        paper: tx.token({ description: 'Editor and document ground' }),
        canvas: tx.token({ description: 'Preview canvas behind the artboard' }),
        chrome: tx.token({ description: 'Bars, rails and panel ground' }),
        control: tx.token({ description: 'Resting control fill' }),
        controlActive: tx.token({ description: 'Selected control fill' }),
        hairline: tx.token({ description: 'Rules and outlines' }),
        ink: tx.token({ description: 'Primary text' }),
        inkSecondary: tx.token({ description: 'Secondary text' }),
        inkTertiary: tx.token({ description: 'Labels and placeholders' }),
        accent: tx.token({ description: 'Accent fill' }),
        accentInk: tx.token({ description: 'Accent text and focus' }),
        accentSoft: tx.token({ description: 'Accent tint' }),
        ok: tx.token({ description: 'Committed, passing' }),
        okSoft: tx.token(),
        warn: tx.token({ description: 'Unchanged, attention' }),
        warnSoft: tx.token(),
        danger: tx.token({ description: 'Failed, rejected' }),
        dangerSoft: tx.token(),
    },
    font: {
        sans: tx.token({ override: 'tailwind-default' }),
        mono: tx.token({ override: 'tailwind-default' }),
    },
    text: {
        caption: tx.token(),
        ui: tx.token(),
        body: tx.token(),
        title: tx.token(),
    },
    fontWeight: {
        body: tx.token(),
        label: tx.token(),
        heading: tx.token(),
    },
    radius: {
        control: tx.token(),
        panel: tx.token(),
        pill: tx.token(),
    },
    shadow: {
        control: tx.token(),
        artboard: tx.token(),
        popover: tx.token(),
    },
})
