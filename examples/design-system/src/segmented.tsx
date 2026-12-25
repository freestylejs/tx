import { tx } from '@tailwind-x/core'
import { uiTokens as t } from './tokens.js'

const styles = tx.create({
    group: {
        display: 'inline-flex',
        gap: 'gap-0.5',
        padding: 'p-0.5',
        borderRadius: t.radius.control,
        backgroundColor: t.color.raised,
        borderWidth: 'border',
        borderColor: t.color.line,
    },
    option: {
        padding: ['px-2.5', 'py-1'],
        borderRadius: 'rounded-[calc(var(--radius-control)-2px)]',
        fontSize: 'text-xs',
        fontWeight: 'font-medium',
        color: t.color.subtle,
        cursor: 'cursor-pointer',
        transitionProperty: 'transition-colors',
        $hover: { color: t.color.ink },
        $focusVisible: {
            outlineWidth: 'outline-2',
            outlineColor: 'outline-brand',
        },
        // The selected option is styled from its ARIA state, so markup and
        // styling cannot disagree.
        $ariaSelected: {
            backgroundColor: t.color.surface,
            color: t.color.ink,
            boxShadow: t.shadow.surface,
        },
    },
})

export type SegmentedOption<Value extends string> = {
    readonly value: Value
    readonly label: string
}

export type SegmentedControlProps<Value extends string> = {
    readonly label: string
    readonly value: Value
    readonly options: readonly SegmentedOption<Value>[]
    readonly onChange: (value: Value) => void
}

export function SegmentedControl<Value extends string>({
    label,
    value,
    options,
    onChange,
}: SegmentedControlProps<Value>) {
    return (
        <div role="tablist" aria-label={label} {...tx.props(styles.group)}>
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    role="tab"
                    aria-selected={option.value === value}
                    onClick={() => onChange(option.value)}
                    {...tx.props(styles.option)}
                >
                    {option.label}
                </button>
            ))}
        </div>
    )
}
