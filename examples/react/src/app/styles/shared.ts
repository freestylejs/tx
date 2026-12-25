import { tx } from '@tailwind-x/core'
import { tokens } from '../design/tokens.js'

export const interactive = tx.style({
    cursor: 'cursor-pointer',
    $hover: { opacity: 'opacity-90' },
    $focus: { backgroundColor: 'bg-blue-50' },
})

export const shared = tx.create({
    root: {
        ...interactive,
        backgroundColor: 'bg-surface',
        color: 'text-foreground',
    },
    panel: {
        backgroundColor: tokens.color.surface,
        borderRadius: tokens.radius.panel,
        textShadow: tokens.textShadow.heading,
    },
})
