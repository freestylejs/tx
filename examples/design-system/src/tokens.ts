import { tx } from '@tailwind-x/core'

/**
 * The design system's Token Contract: names and roles only. Values live in
 * Theme Families (`theme.ts`), and applications re-theme them through
 * `tx.packageTokens('@tx-examples/design-system', 'uiTokens')`.
 */
export const uiTokens = tx.defineTokens({
    color: {
        canvas: tx.token({ description: 'Page background' }),
        surface: tx.token({ description: 'Cards, panels and inputs' }),
        raised: tx.token({ description: 'Hovered rows, table headers' }),
        ink: tx.token({ description: 'Body text' }),
        subtle: tx.token({ description: 'Secondary text and icons' }),
        line: tx.token({ description: 'Hairline borders and dividers' }),
        brand: tx.token({ description: 'Primary actions and focus rings' }),
        brandInk: tx.token({ description: 'Text on the brand color' }),
        brandSoft: tx.token({ description: 'Brand-tinted backgrounds' }),
        positive: tx.token(),
        positiveSoft: tx.token(),
        caution: tx.token(),
        cautionSoft: tx.token(),
        critical: tx.token(),
        criticalSoft: tx.token(),
    },
    radius: {
        control: tx.token({ description: 'Buttons, inputs, badges' }),
        surface: tx.token({ description: 'Cards and dialogs' }),
    },
    spacing: {
        controlX: tx.token(),
        controlY: tx.token(),
    },
    shadow: {
        surface: tx.token(),
        overlay: tx.token(),
    },
    ease: {
        standard: tx.token(),
    },
})
