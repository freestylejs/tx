import type { HTMLAttributes, ReactNode } from 'react'
import { tx } from '@tailwind-x/core'

type DataAttributes = {
    readonly [name: `data-${string}`]: string | number | boolean | undefined
}

const tooltip = tx.create({
    trigger: { display: 'inline-flex' },
    content: {
        $groupHover: { opacity: 'opacity-100' },
        $before: { WebkitFontSmoothing: 'antialiased' },
        $after: { WebkitFontSmoothing: 'antialiased' },
    },
})

export type TooltipProps = {
    readonly label: ReactNode
    readonly children: ReactNode
    readonly groupProps?: HTMLAttributes<HTMLSpanElement> & DataAttributes
    readonly contentProps?: HTMLAttributes<HTMLSpanElement> & DataAttributes
}

export function Tooltip({
    label,
    children,
    groupProps,
    contentProps,
}: TooltipProps) {
    return (
        <span
            {...groupProps}
            className={['group relative inline-flex', groupProps?.className]
                .filter(Boolean)
                .join(' ')}
        >
            <span {...tx.props(tooltip.trigger)}>{children}</span>
            <span
                {...contentProps}
                className={[
                    tx.className(tooltip.content),
                    'pointer-events-none absolute inset-x-0 top-full z-10 mt-2 rounded-md bg-black px-3 py-1 text-center text-white text-xs opacity-0 content-none',
                    contentProps?.className,
                ].join(' ')}
            >
                {label}
            </span>
        </span>
    )
}
