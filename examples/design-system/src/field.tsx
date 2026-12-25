import { type InputHTMLAttributes, type ReactNode, useId } from 'react'
import { tx } from '@tailwind-x/core'
import { uiTokens as t } from './tokens.js'

/**
 * What an application may change on a text input: its colors and its width.
 * Anything else (padding, typography, focus ring) stays the design system's.
 */
export const inputXstyle = tx.defineStyleContract(
    '@tx-examples/design-system/Input.xstyle',
    {
        keys: [
            'backgroundColor',
            'color',
            'borderColor',
            'width',
            'fontFamily',
        ],
    }
)

export type InputXstyle = tx.Infer<typeof inputXstyle>

const styles = tx.create({
    field: { display: 'grid', gap: 'gap-1.5' },
    label: {
        fontSize: 'text-sm',
        fontWeight: 'font-medium',
        color: t.color.ink,
    },
    hint: { fontSize: 'text-xs', color: t.color.subtle },
    error: { fontSize: 'text-xs', color: t.color.critical },
})

const input = tx.create({
    base: {
        display: 'block',
        width: 'w-full',
        padding: [
            tx.member('paddingInline', t.spacing.controlX),
            tx.member('paddingBlock', t.spacing.controlY),
        ],
        borderRadius: t.radius.control,
        borderWidth: 'border',
        borderColor: t.color.line,
        backgroundColor: t.color.surface,
        color: t.color.ink,
        fontSize: 'text-sm',
        outlineStyle: 'outline-none',
        transitionProperty: 'transition-colors',
        $placeholder: { color: t.color.subtle },
        $hover: { borderColor: 'border-subtle' },
        $focusVisible: {
            borderColor: t.color.brand,
            boxShadow: ['ring-2', 'ring-brand/30'],
        },
        $disabled: {
            backgroundColor: t.color.raised,
            cursor: 'cursor-not-allowed',
        },
    },
    invalid: {
        borderColor: t.color.critical,
        $hover: { borderColor: t.color.critical },
        $focusVisible: {
            borderColor: t.color.critical,
            boxShadow: ['ring-2', 'ring-critical/30'],
        },
    },
})

export type FieldProps = {
    readonly label: ReactNode
    readonly hint?: ReactNode
    /** An error replaces the hint and marks the input invalid. */
    readonly error?: ReactNode
    readonly xstyle?: InputXstyle
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'style'>

export function Field({ label, hint, error, xstyle, id, ...rest }: FieldProps) {
    const fallbackId = useId()
    const inputId = id ?? fallbackId
    const noteId = `${inputId}-note`
    const note = error ?? hint
    return (
        <div {...tx.props(styles.field)}>
            <label htmlFor={inputId} {...tx.props(styles.label)}>
                {label}
            </label>
            <input
                id={inputId}
                aria-invalid={error ? true : undefined}
                aria-describedby={note ? noteId : undefined}
                {...rest}
                {...tx.props(input.base, error ? input.invalid : null, xstyle)}
            />
            {note ? (
                <p
                    id={noteId}
                    {...tx.props(error ? styles.error : styles.hint)}
                >
                    {note}
                </p>
            ) : null}
        </div>
    )
}
