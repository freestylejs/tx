import type { HTMLAttributes, ReactNode } from 'react'
import { tx } from '@tailwind-x/core'

type DataAttributes = {
    readonly [name: `data-${string}`]: string | number | boolean | undefined
}

const stack = tx.create({
    root: { display: 'flex' },
    vertical: { flexDirection: 'flex-col', gap: 'gap-3' },
    horizontal: { flexDirection: 'flex-row', gap: 'gap-4' },
})

export type StackProps = {
    readonly vertical?: boolean
    readonly children: ReactNode
    readonly className?: string
} & Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'className'> &
    DataAttributes

export function Stack({
    vertical = false,
    children,
    className,
    ...rest
}: StackProps) {
    const composed = tx.compose(
        stack.root,
        vertical ? stack.vertical : stack.horizontal
    )
    const classes = [tx.className(composed), className]
        .filter(Boolean)
        .join(' ')
    return (
        <div {...rest} className={classes}>
            {children}
        </div>
    )
}
