import type { ReactNode } from 'react'
import { tx } from '@tailwind-x/core'
import { uiTokens as t } from './tokens.js'

const styles = tx.create({
    base: {
        display: 'inline-flex',
        alignItems: 'items-center',
        gap: 'gap-1.5',
        padding: ['px-2', 'py-0.5'],
        borderRadius: 'rounded-full',
        fontSize: 'text-xs',
        fontWeight: 'font-medium',
        whiteSpace: 'whitespace-nowrap',
    },
    neutral: { backgroundColor: t.color.raised, color: t.color.subtle },
    brand: { backgroundColor: t.color.brandSoft, color: t.color.brand },
    positive: {
        backgroundColor: t.color.positiveSoft,
        color: t.color.positive,
    },
    caution: { backgroundColor: t.color.cautionSoft, color: t.color.caution },
    critical: {
        backgroundColor: t.color.criticalSoft,
        color: t.color.critical,
    },
    dot: {
        display: 'block',
        width: 'w-1.5',
        height: 'h-1.5',
        borderRadius: 'rounded-full',
        backgroundColor: 'bg-current',
    },
})

export const badge = tx.recipe({
    base: styles.base,
    variants: {
        tone: {
            neutral: styles.neutral,
            brand: styles.brand,
            positive: styles.positive,
            caution: styles.caution,
            critical: styles.critical,
        },
    },
    defaultVariants: { tone: 'neutral' },
})

export type BadgeProps = tx.Infer<typeof badge> & {
    readonly children: ReactNode
    /** Shows a leading status dot in the badge's color. */
    readonly dot?: boolean
}

export function Badge({ tone, dot = false, children }: BadgeProps) {
    return (
        <span {...tx.props(badge({ tone }))}>
            {dot ? <span {...tx.props(styles.dot)} aria-hidden="true" /> : null}
            {children}
        </span>
    )
}
