import { tx } from '@tailwind-x/core'
import { tokens } from '../design/tokens.js'

export const buttonStyles = tx.create({
    base: {
        display: 'inline-flex',
        alignItems: 'items-center',
        justifyContent: 'justify-center',
        gap: 'gap-2',
        padding: [
            tx.member('paddingInline', tokens.spacing.controlX),
            tx.member('paddingBlock', tokens.spacing.controlY),
        ],
        borderRadius: tokens.radius.control,
        backgroundColor: tokens.color.accent,
        color: tokens.color.foreground,
        fontWeight: tokens.fontWeight.semibold,
        transitionTimingFunction: tokens.ease.emphasized,
        $hover: { backgroundColor: tokens.color.accentHover },
        $active: { backgroundColor: tokens.color.accentHover },
    },
    brand: { backgroundColor: tokens.color.accent },
    danger: { backgroundColor: 'bg-red-500' },
    ghost: { backgroundColor: 'bg-transparent' },
    small: { padding: ['px-2', 'py-1'] },
    medium: {
        padding: [
            tx.member('paddingInline', tokens.spacing.controlX),
            tx.member('paddingBlock', tokens.spacing.controlY),
        ],
    },
    dangerEmphasis: { boxShadow: tokens.shadow.modal },
    disabled: { opacity: 'opacity-50', cursor: 'cursor-not-allowed' },
})

export const button = tx.recipe({
    base: buttonStyles.base,
    variants: {
        tone: {
            brand: buttonStyles.brand,
            danger: buttonStyles.danger,
            ghost: buttonStyles.ghost,
        },
        size: {
            sm: buttonStyles.small,
            md: buttonStyles.medium,
        },
    },
    compoundVariants: [
        {
            when: { tone: 'danger', size: 'md' },
            use: buttonStyles.dangerEmphasis,
        },
    ],
    defaultVariants: { tone: 'brand', size: 'md' },
})
