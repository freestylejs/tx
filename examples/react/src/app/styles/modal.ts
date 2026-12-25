import { tx } from '@tailwind-x/core'
import { tokens } from '../design/tokens.js'
import { dataOpen } from './variants.js'

export const modal = tx.create({
    overlay: {
        backgroundColor: 'bg-black',
        position: 'fixed',
        width: 'w-full',
        height: 'h-full',
        zIndex: 'z-50',
        $before: { WebkitFontSmoothing: 'antialiased' },
        $after: { WebkitFontSmoothing: 'antialiased' },
    },
    panel: {
        backgroundColor: tokens.color.surface,
        borderRadius: tokens.radius.panel,
        boxShadow: tokens.shadow.modal,
        color: tokens.color.foreground,
        opacity: 'opacity-0',
        perspective: tokens.perspective.modal,
        [dataOpen]: { opacity: 'opacity-100' },
        $md: { padding: 'p-6' },
    },
})
