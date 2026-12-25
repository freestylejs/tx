import type { InputHTMLAttributes } from 'react'
import { tx } from '@tailwind-x/core'
import type { inputXstyle } from '../contracts/control.contract.js'
import { field } from '../styles/field.js'

export type InputProps = {
    readonly className?: string
    readonly xstyle?: tx.Infer<typeof inputXstyle>
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'className'>

export function Input({ className, xstyle, ...rest }: InputProps) {
    const resolved = tx.props(field.input, xstyle)
    const classes = [resolved.className, className].filter(Boolean).join(' ')
    return <input {...rest} {...resolved} className={classes} />
}
