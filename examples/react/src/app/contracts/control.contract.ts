import { tx } from '@tailwind-x/core'
import { interactive } from '../styles/shared.js'

export const inputXstyle = tx.defineStyleContract(
    '@tx-examples/react/Input.xstyle',
    {
        keys: [
            'display',
            'alignItems',
            'borderRadius',
            'backgroundColor',
            'color',
            'borderColor',
            'inset',
            'cursor',
            'opacity',
        ],
    }
)

export const controlInput = inputXstyle.style({
    display: 'inline-flex',
    alignItems: 'items-center',
    borderRadius: 'rounded-md',
})

export const controlStyles = {
    input: controlInput,
}

export const controlInteractive = inputXstyle.style({
    ...interactive,
    backgroundColor: 'bg-surface',
    color: 'text-foreground',
})

export type InputXstyle = tx.Infer<typeof inputXstyle>
