import type { ButtonHTMLAttributes } from 'react'
import { tx } from '@tailwind-x/core'
import { appTheme } from '../design/theme.js'

type DataAttributes = {
    readonly [name: `data-${string}`]: string | number | boolean | undefined
}

const themeToggle = tx.create({
    root: {
        display: 'inline-flex',
        alignItems: 'items-center',
        borderRadius: 'rounded-full',
        padding: ['px-3', 'py-1.5'],
        $dark: { backgroundColor: 'bg-blue-950', color: 'text-white' },
    },
})

export function ThemeToggle({
    buttonProps,
}: {
    readonly buttonProps?: ButtonHTMLAttributes<HTMLButtonElement> &
        DataAttributes
} = {}) {
    const resolved = tx.props(themeToggle.root)
    return (
        <button
            {...buttonProps}
            {...appTheme.attrs('dark')}
            {...resolved}
            className={[resolved.className, buttonProps?.className]
                .filter(Boolean)
                .join(' ')}
        >
            Theme
        </button>
    )
}
