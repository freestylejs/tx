import type { HTMLAttributes, ReactNode } from 'react'
import { tx } from '@tailwind-x/core'

const badgeStyles = tx.create({
    base: {
        display: 'inline-flex',
        alignItems: 'items-center',
        borderRadius: 'rounded-full',
        padding: ['px-2', 'py-0.5'],
        fontSize: 'text-xs',
        fontWeight: 'font-medium',
        $dark: { color: 'text-white' },
    },
    neutral: { backgroundColor: 'bg-slate-200', color: 'text-slate-700' },
    success: { backgroundColor: 'bg-emerald-100', color: 'text-emerald-800' },
})

const badge = tx.recipe({
    base: badgeStyles.base,
    variants: {
        tone: {
            neutral: badgeStyles.neutral,
            success: badgeStyles.success,
        },
    },
    defaultVariants: { tone: 'neutral' },
})

export type BadgeProps = {
    readonly tone?: 'neutral' | 'success'
    readonly children: ReactNode
    readonly className?: string
} & Omit<HTMLAttributes<HTMLSpanElement>, 'children' | 'className'>

export function Badge({
    tone = 'neutral',
    children,
    className,
    ...rest
}: BadgeProps) {
    const classes = [tx.className(badge({ tone })), className]
        .filter(Boolean)
        .join(' ')
    return (
        <span {...rest} className={classes}>
            {children}
        </span>
    )
}
