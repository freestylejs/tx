import { tx } from '@tailwind-x/core'
import { appTokens } from './tokens.js'

/**
 * The application's root Theme Family. It owns the root selector and the
 * modes; the design system's tokens follow these modes.
 */
export const appTheme = tx.createTheme(
    appTokens,
    {
        color: {
            sidebar: ['#101828', '#06080d'],
            sidebarInk: ['#cfd6e4', '#aab3c5'],
            chartPrimary: ['#3157e0', '#7d98ff'],
            chartMuted: ['#c9d3f5', '#2a3560'],
        },
        spacing: { rail: '15rem', page: '2rem' },
    },
    { defaultMode: 'system' }
)
