import type { HTMLAttributes, ReactNode } from 'react'
import { tx } from '@tailwind-x/core'
import { uiTokens as t } from './tokens.js'

/**
 * What an application may change on a card: its surface colors, its
 * elevation and its width. Its layout, its corners, its header and its footer
 * stay the design system's.
 */
export const cardXstyle = tx.defineStyleContract(
    '@tx-examples/design-system/Card.xstyle',
    {
        keys: ['backgroundColor', 'borderColor', 'boxShadow', 'width'],
    }
)

export type CardXstyle = tx.Infer<typeof cardXstyle>

const styles = tx.create({
    root: {
        display: 'flex',
        flexDirection: 'flex-col',
        backgroundColor: t.color.surface,
        color: t.color.ink,
        borderWidth: 'border',
        borderColor: t.color.line,
        borderRadius: t.radius.surface,
        boxShadow: t.shadow.surface,
        overflow: 'overflow-hidden',
    },
    header: {
        display: 'flex',
        alignItems: 'items-start',
        justifyContent: 'justify-between',
        gap: 'gap-4',
        padding: ['px-5', 'pt-4', 'pb-3'],
    },
    title: { fontSize: 'text-sm', fontWeight: 'font-semibold' },
    description: {
        fontSize: 'text-xs',
        color: t.color.subtle,
        margin: 'mt-0.5',
    },
    body: { padding: ['px-5', 'pb-5'], flex: 'flex-1' },
    footer: {
        display: 'flex',
        alignItems: 'items-center',
        justifyContent: 'justify-end',
        gap: 'gap-2',
        padding: ['px-5', 'py-3'],
        borderWidth: 'border-t',
        borderColor: t.color.line,
        backgroundColor: t.color.raised,
    },
    flushBody: { padding: 'p-0' },
    interactive: {
        cursor: 'cursor-pointer',
        transitionProperty: 'transition-shadow',
        $hover: { boxShadow: t.shadow.overlay },
    },
    highlighted: { borderColor: t.color.brand },
})

export const card = tx.slotRecipe({
    slots: ['root', 'header', 'title', 'description', 'body', 'footer'],
    base: {
        root: styles.root,
        header: styles.header,
        title: styles.title,
        description: styles.description,
        body: styles.body,
        footer: styles.footer,
    },
    variants: {
        padding: { normal: {}, flush: { body: styles.flushBody } },
        interactive: { true: { root: styles.interactive }, false: {} },
        highlighted: { true: { root: styles.highlighted }, false: {} },
    },
    defaultVariants: {
        padding: 'normal',
        interactive: false,
        highlighted: false,
    },
})

export type CardProps = tx.Infer<typeof card> & {
    readonly title?: ReactNode
    readonly description?: ReactNode
    /** Content placed at the header's end, such as a menu or a badge. */
    readonly actions?: ReactNode
    readonly footer?: ReactNode
    readonly children?: ReactNode
    readonly xstyle?: CardXstyle
} & Omit<HTMLAttributes<HTMLElement>, 'className' | 'style' | 'title'>

export function Card({
    title,
    description,
    actions,
    footer,
    children,
    padding,
    interactive,
    highlighted,
    xstyle,
    ...rest
}: CardProps) {
    const slots = card({ padding, interactive, highlighted }, { root: xstyle })
    return (
        <section {...rest} {...tx.props(slots.root)}>
            {title || actions ? (
                <header {...tx.props(slots.header)}>
                    <div>
                        {title ? (
                            <h3 {...tx.props(slots.title)}>{title}</h3>
                        ) : null}
                        {description ? (
                            <p {...tx.props(slots.description)}>
                                {description}
                            </p>
                        ) : null}
                    </div>
                    {actions}
                </header>
            ) : null}
            <div {...tx.props(slots.body)}>{children}</div>
            {footer ? (
                <footer {...tx.props(slots.footer)}>{footer}</footer>
            ) : null}
        </section>
    )
}
