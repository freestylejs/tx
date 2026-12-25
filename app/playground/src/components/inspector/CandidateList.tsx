import { tx } from '@tailwind-x/core'
import { chip, text } from '../../design/styles.js'
import { layout } from './layout.js'

const SHOWN = 60

/** Candidates a revision gained or lost, as chips. */
export function CandidateList({
    label,
    values,
    tone,
}: {
    readonly label: string
    readonly values: readonly string[]
    readonly tone: 'ok' | 'danger'
}) {
    if (values.length === 0) return null
    return (
        <div {...tx.props(layout.kv)}>
            <span {...tx.props(text.tertiary)}>
                {label} ({values.length})
            </span>
            <span {...tx.props(layout.list)}>
                {values.slice(0, SHOWN).map((value) => (
                    <span key={value} className={tx.className(chip({ tone }))}>
                        {value}
                    </span>
                ))}
                {values.length > SHOWN ? (
                    <span {...tx.props(text.tertiary)}>
                        +{values.length - SHOWN}
                    </span>
                ) : null}
            </span>
        </div>
    )
}
