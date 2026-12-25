import { tx } from '@tailwind-x/core'

// Each workspace picks an accent. An accent re-themes the design system's
// brand tokens, in both modes, for everything under its attributes.
const ui = tx.packageTokens('@tx-examples/design-system', 'uiTokens')

export const tealAccent = tx.createThemeOverride(ui, {
    color: {
        brand: ['#0f8f86', '#4fd1c5'],
        brandSoft: ['#dcf5f2', '#0f2a28'],
    },
})

export const roseAccent = tx.createThemeOverride(ui, {
    color: {
        brand: ['#d0315c', '#ff7a9c'],
        brandSoft: ['#fde6ec', '#33141d'],
    },
})
