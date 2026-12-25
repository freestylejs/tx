import type { HTMLAttributes, ReactNode } from 'react'
import { tx } from '@tailwind-x/core'
import { modal } from '../styles/modal.js'

type DataAttributes = {
    readonly [name: `data-${string}`]: string | number | boolean | undefined
}

export type ModalProps = {
    readonly open?: boolean
    readonly children: ReactNode
    readonly panelProps?: HTMLAttributes<HTMLDivElement> & DataAttributes
}

export function Modal({ open = false, children, panelProps }: ModalProps) {
    const resolvedPanel = tx.props(modal.panel)
    return (
        <div className="fixed inset-0 z-50 content-none">
            <div {...tx.props(modal.overlay)} />
            <div
                {...panelProps}
                {...resolvedPanel}
                data-open={open ? '' : undefined}
                className={[
                    resolvedPanel.className,
                    'relative mx-auto mt-24 w-full max-w-md',
                    panelProps?.className,
                ].join(' ')}
            >
                {children}
            </div>
        </div>
    )
}
