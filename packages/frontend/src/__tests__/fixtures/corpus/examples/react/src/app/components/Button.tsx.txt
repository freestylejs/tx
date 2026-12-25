import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { tx } from '@tailwind-x/core'
import { button, buttonStyles } from '../styles/button.js'

export type ButtonProps = {
    readonly tone?: 'brand' | 'danger' | 'ghost'
    readonly size?: 'sm' | 'md'
    readonly children: ReactNode
    readonly className?: string
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'>

export function Button({
    tone = 'brand',
    size = 'md',
    children,
    className,
    ...rest
}: ButtonProps) {
    const classes = [
        tx.className(
            button({ tone, size }, rest.disabled ? buttonStyles.disabled : null)
        ),
        className,
    ]
        .filter(Boolean)
        .join(' ')
    return (
        <button {...rest} className={classes}>
            {children}
        </button>
    )
}
