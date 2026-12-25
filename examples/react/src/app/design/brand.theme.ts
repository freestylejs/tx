import { tx } from '@tailwind-x/core'
import { appTheme } from './theme.js'

export const brandTheme = tx.createThemeOverride(appTheme, {
    color: {
        accent: ['oklch(0.55 0.24 12)', 'oklch(0.7 0.2 12)'],
        accentHover: ['oklch(0.48 0.26 12)', 'oklch(0.78 0.16 12)'],
        brand: {
            DEFAULT: 'oklch(0.55 0.24 12)',
        },
    },
    radius: {
        control: '0.375rem',
    },
})
