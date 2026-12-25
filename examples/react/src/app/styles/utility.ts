import { tx } from '@tailwind-x/core'

export const escaped = tx.style({ backgroundColor: tx.css.raw('bg-blue-500') })
export const custom = tx.style({ content: tx.css.raw('content-auto') })

export const utilityStyles = tx.style({
    cursor: 'cursor-pointer',
    boxShadow: ['ring-2', 'ring-blue-300'],
    backgroundColor: 'bg-[#fff]',
    WebkitFontSmoothing: 'antialiased',
    overflow: 'truncate',
})

export const resolvedUtility = tx.props(utilityStyles)
