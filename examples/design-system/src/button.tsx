import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { tx } from '@tailwind-x/core'
import { uiTokens as t } from './tokens.js'

/**
 * What an application may change on a button: its colors and its width.
 * Its spacing, its type and its focus and disabled looks stay the design
 * system's.
 */
export const buttonXstyle = tx.defineStyleContract(
    '@tx-examples/design-system/Button.xstyle',
    {
        keys: ['backgroundColor', 'color', 'borderColor', 'width'],
    }
)

export type ButtonXstyle = tx.Infer<typeof buttonXstyle>

const styles = tx.create({
    base: {
        display: 'inline-flex',
        alignItems: 'items-center',
        justifyContent: 'justify-center',
        gap: 'gap-2',
        padding: [
            tx.member('paddingInline', t.spacing.controlX),
            tx.member('paddingBlock', t.spacing.controlY),
        ],
        borderRadius: t.radius.control,
        borderWidth: 'border',
        borderColor: 'border-transparent',
        fontSize: 'text-sm',
        fontWeight: 'font-medium',
        whiteSpace: 'whitespace-nowrap',
        cursor: 'cursor-pointer',
        transitionProperty: 'transition-colors',
        transitionTimingFunction: t.ease.standard,
        outlineStyle: 'outline-none',
        $focusVisible: { boxShadow: ['ring-2', 'ring-brand/40'] },
        $disabled: { opacity: 'opacity-50', cursor: 'cursor-not-allowed' },
    },
    primary: {
        backgroundColor: t.color.brand,
        color: t.color.brandInk,
        $hover: { backgroundColor: 'bg-brand/90' },
    },
    secondary: {
        backgroundColor: t.color.surface,
        color: t.color.ink,
        borderColor: t.color.line,
        boxShadow: t.shadow.surface,
        $hover: { backgroundColor: t.color.raised },
    },
    ghost: {
        backgroundColor: 'bg-transparent',
        color: t.color.subtle,
        $hover: { backgroundColor: t.color.raised, color: t.color.ink },
    },
    danger: {
        backgroundColor: t.color.critical,
        color: 'text-white',
        $hover: { backgroundColor: 'bg-critical/90' },
    },
    sm: { padding: ['px-2.5', 'py-1'], fontSize: 'text-xs' },
    lg: { padding: ['px-5', 'py-2.5'], fontSize: 'text-base' },
    block: { width: 'w-full' },
})

export const button = tx.recipe({
    base: styles.base,
    variants: {
        intent: {
            primary: styles.primary,
            secondary: styles.secondary,
            ghost: styles.ghost,
            danger: styles.danger,
        },
        size: { sm: styles.sm, md: {}, lg: styles.lg },
        block: { true: styles.block, false: {} },
    },
    defaultVariants: { intent: 'primary', size: 'md', block: false },
})

export type ButtonVariants = tx.Infer<typeof button>

export type ButtonProps = ButtonVariants & {
    readonly children: ReactNode
    /** Caller styles merge last: a later key replaces the button's own. */
    readonly xstyle?: ButtonXstyle
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style'>

export function Button({
    intent,
    size,
    block,
    xstyle,
    children,
    type = 'button',
    ...rest
}: ButtonProps) {
    return (
        <button
            type={type}
            {...rest}
            {...tx.props(button({ intent, size, block }), xstyle)}
        >
            {children}
        </button>
    )
}
