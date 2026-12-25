import { tx } from '@tailwind-x/core'
import { tokens } from '../design/tokens.js'

const peerChecked = tx.condition('peer-checked')

export const field = tx.create({
    label: {
        fontSize: tokens.text.caption,
        fontWeight: tokens.fontWeight.medium,
        letterSpacing: tokens.tracking.heading,
        $peerChecked: { color: tokens.color.accent },
    },
    hint: {
        fontSize: tokens.text.caption,
        [peerChecked]: { color: tokens.color.accent },
    },
    input: {
        backgroundColor: tokens.color.surface,
        borderColor: 'border-border',
        borderRadius: tokens.radius.control,
        color: tokens.color.foreground,
        boxShadow: tokens.insetShadow.control,
        lineHeight: tokens.leading.body,
        padding: [
            tx.member('paddingInline', tokens.spacing.controlX),
            tx.member('paddingBlock', tokens.spacing.compact),
        ],
        $disabled: { opacity: 'opacity-50' },
        $placeholderShown: { borderColor: 'border-muted' },
        $focus: { borderColor: 'border-accent' },
        $focusVisible: { borderColor: 'border-accent' },
        $dark: { backgroundColor: tokens.color.surface },
    },
})
