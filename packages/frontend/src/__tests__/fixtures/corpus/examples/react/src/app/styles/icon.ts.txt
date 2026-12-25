import { tx } from '@tailwind-x/core'

const childSvg = tx.condition('[&>svg]')

export const icon = tx.style({
    display: 'block',
    [childSvg]: {
        fill: 'fill-current',
        width: 'w-4',
        height: 'h-4',
    },
})
