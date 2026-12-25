import { tx } from '@tailwind-x/core'
import { uiTokens as t } from './tokens.js'

// The fill's width is a runtime value: one static `w-(--…)` utility, and the
// value travels in the element's `style` (`tx.css.variable`).
const fill = tx.css.variable('width', { name: 'progress-fill' })

const styles = tx.create({
    track: {
        position: 'relative',
        height: 'h-2',
        width: 'w-full',
        overflow: 'overflow-hidden',
        borderRadius: 'rounded-full',
        backgroundColor: t.color.raised,
    },
    fill: {
        position: 'absolute',
        inset: ['inset-y-0', 'left-0'],
        width: fill.ref,
        borderRadius: 'rounded-full',
        backgroundColor: t.color.brand,
        transitionProperty: 'transition-[width]',
        transitionDuration: 'duration-300',
    },
    caution: { backgroundColor: t.color.caution },
    critical: { backgroundColor: t.color.critical },
})

export type ProgressProps = {
    /** 0 to 100. */
    readonly value: number
    readonly label: string
}

/** A meter whose color follows the value: caution from 75, critical from 90. */
export function Progress({ value, label }: ProgressProps) {
    const clamped = Math.min(100, Math.max(0, value))
    const tone =
        clamped >= 90 ? styles.critical : clamped >= 75 ? styles.caution : null
    return (
        <div
            role="meter"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={clamped}
            {...tx.props(styles.track)}
        >
            <div {...tx.props(styles.fill, tone, fill.set(`${clamped}%`))} />
        </div>
    )
}
