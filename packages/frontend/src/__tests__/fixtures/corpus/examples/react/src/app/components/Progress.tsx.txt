import type { CSSProperties, HTMLAttributes } from 'react'
import { tx } from '@tailwind-x/core'

const progress = tx.css.variable('width', { name: 'progress' })
const progressFill = tx.style({ width: progress.ref })

type DataAttributes = {
    readonly [name: `data-${string}`]: string | number | boolean | undefined
}

export type ProgressProps = {
    readonly value: number
    readonly trackProps?: HTMLAttributes<HTMLDivElement> & DataAttributes
    readonly fillProps?: HTMLAttributes<HTMLDivElement> & DataAttributes
}

export function Progress({ value, trackProps, fillProps }: ProgressProps) {
    const resolved = tx.props(progressFill, progress.set(`${value}%`))
    const style = (resolved.style ?? {}) as CSSProperties
    return (
        <div
            {...trackProps}
            className={[
                'relative h-2 w-full overflow-hidden rounded-full bg-slate-200',
                trackProps?.className,
            ]
                .filter(Boolean)
                .join(' ')}
        >
            <div
                {...fillProps}
                className={[
                    resolved.className,
                    'absolute inset-y-0 left-0 rounded-full bg-blue-600',
                    fillProps?.className,
                ]
                    .filter(Boolean)
                    .join(' ')}
                style={{ ...style, ...fillProps?.style }}
            />
        </div>
    )
}
