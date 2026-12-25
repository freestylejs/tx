import { tx } from '@tailwind-x/core'

/** The application's own tokens; the design system brings `uiTokens`. */
export const appTokens = tx.defineTokens({
    color: {
        sidebar: tx.token({ description: 'Navigation rail background' }),
        sidebarInk: tx.token(),
        chartPrimary: tx.token({ description: 'Current period series' }),
        chartMuted: tx.token({ description: 'Previous period series' }),
    },
    spacing: {
        rail: tx.token({ description: 'Navigation rail width' }),
        page: tx.token({ description: 'Page gutter' }),
    },
})
