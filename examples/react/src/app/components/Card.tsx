import type { HTMLAttributes, ReactNode } from 'react'
import { tx } from '@tailwind-x/core'
import { card, cardIconOverride } from '../styles/card.js'

type DataAttributes = {
    readonly [name: `data-${string}`]: string | number | boolean | undefined
}

export type CardProps = {
    readonly tone?: 'brand' | 'neutral'
    readonly size?: 'standard' | 'hero'
    readonly icon?: ReactNode
    readonly children: ReactNode
    readonly className?: string
    readonly highlightIcon?: boolean
    readonly iconProps?: HTMLAttributes<HTMLSpanElement> & DataAttributes
} & Omit<HTMLAttributes<HTMLElement>, 'children' | 'className'> &
    DataAttributes

export function Card({
    tone = 'neutral',
    size = 'standard',
    icon,
    children,
    className,
    highlightIcon = false,
    iconProps,
    ...rest
}: CardProps) {
    const slots = card(
        { tone, size },
        highlightIcon ? { icon: cardIconOverride } : {}
    )
    const classes = [tx.className(slots.root), className]
        .filter(Boolean)
        .join(' ')
    return (
        <article {...rest} className={classes}>
            {icon ? (
                <span
                    {...iconProps}
                    {...tx.props(slots.icon)}
                    className={[tx.className(slots.icon), iconProps?.className]
                        .filter(Boolean)
                        .join(' ')}
                >
                    {icon}
                </span>
            ) : null}
            <div className="group">{children}</div>
        </article>
    )
}
