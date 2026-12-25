import { tx } from '@tailwind-x/core/entries/admin'

export const adminTokens = tx.defineTokens({
    color: {
        surface: tx.token({ description: 'Admin canvas background' }),
        foreground: tx.token(),
        accent: tx.token(),
        border: tx.token(),
    },
    spacing: {
        page: tx.token(),
    },
    radius: {
        panel: tx.token(),
    },
    shadow: {
        panel: tx.token(),
    },
})

export const adminTheme = tx.createTheme(
    adminTokens,
    {
        color: {
            surface: ['#f6f7f9', '#0d1117'],
            foreground: ['#1f2933', '#f0f3f6'],
            accent: ['oklch(0.58 0.18 265)', 'oklch(0.7 0.15 265)'],
            border: ['oklch(0.88 0.01 255)', 'oklch(0.3 0.01 255)'],
        },
        spacing: {
            page: '1.5rem',
        },
        radius: {
            panel: '0.5rem',
        },
        shadow: {
            panel: tx.css.shadow([
                '0 1px 3px rgb(0 0 0 / 0.08)',
                '0 1px 2px rgb(0 0 0 / 0.04)',
            ]),
        },
    },
    { defaultMode: 'system', root: true }
)
