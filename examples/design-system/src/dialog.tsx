import { type ReactNode, useEffect, useRef } from 'react'
import { tx } from '@tailwind-x/core'
import { uiTokens as t } from './tokens.js'

const styles = tx.create({
    dialog: {
        width: 'w-full',
        maxWidth: 'max-w-md',
        margin: 'm-auto',
        padding: 'p-0',
        backgroundColor: t.color.surface,
        color: t.color.ink,
        borderWidth: 'border',
        borderColor: t.color.line,
        borderRadius: t.radius.surface,
        boxShadow: t.shadow.overlay,
        $backdrop: {
            backgroundColor: 'bg-black/40',
            backdropFilter: 'backdrop-blur-[2px]',
        },
    },
    body: { display: 'grid', gap: 'gap-2', padding: ['px-6', 'pt-5', 'pb-4'] },
    title: { fontSize: 'text-base', fontWeight: 'font-semibold' },
    description: { fontSize: 'text-sm', color: t.color.subtle },
    actions: {
        display: 'flex',
        justifyContent: 'justify-end',
        gap: 'gap-2',
        padding: ['px-6', 'py-4'],
        backgroundColor: t.color.raised,
        borderRadius: 'rounded-b-[inherit]',
    },
})

export type DialogProps = {
    readonly open: boolean
    readonly title: ReactNode
    readonly description?: ReactNode
    /** Buttons for the dialog's footer, the confirming action last. */
    readonly actions: ReactNode
    readonly onClose: () => void
    readonly children?: ReactNode
}

/** A modal built on the native `<dialog>`: focus trap, Escape and backdrop. */
export function Dialog({
    open,
    title,
    description,
    actions,
    onClose,
    children,
}: DialogProps) {
    const ref = useRef<HTMLDialogElement>(null)
    useEffect(() => {
        const dialog = ref.current
        if (!dialog) return
        if (open && !dialog.open) dialog.showModal()
        if (!open && dialog.open) dialog.close()
    }, [open])
    return (
        <dialog
            ref={ref}
            onClose={onClose}
            aria-label={typeof title === 'string' ? title : undefined}
            {...tx.props(styles.dialog)}
        >
            <div {...tx.props(styles.body)}>
                <h2 {...tx.props(styles.title)}>{title}</h2>
                {description ? (
                    <p {...tx.props(styles.description)}>{description}</p>
                ) : null}
                {children}
            </div>
            <div {...tx.props(styles.actions)}>{actions}</div>
        </dialog>
    )
}
