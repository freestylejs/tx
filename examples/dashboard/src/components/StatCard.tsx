import { Badge, Card } from '@tx-examples/design-system'
import { tx } from '@tailwind-x/core'

const styles = tx.create({
    value: {
        fontSize: 'text-2xl',
        fontWeight: 'font-semibold',
        fontVariantNumeric: 'tabular-nums',
        letterSpacing: 'tracking-tight',
    },
    foot: {
        display: 'flex',
        alignItems: 'items-center',
        gap: 'gap-2',
        margin: 'mt-2',
        fontSize: 'text-xs',
        color: 'text-subtle',
    },
})

export type StatCardProps = {
    readonly label: string
    readonly value: string
    /** Change against the previous period, in percent. */
    readonly change: number
    /** Whether a rise is good news (revenue) or bad news (churn). */
    readonly risingIsGood?: boolean
}

export function StatCard({
    label,
    value,
    change,
    risingIsGood = true,
}: StatCardProps) {
    const good = change === 0 ? null : change > 0 === risingIsGood
    return (
        <Card title={label}>
            <p {...tx.props(styles.value)}>{value}</p>
            <p {...tx.props(styles.foot)}>
                <Badge
                    tone={
                        good === null
                            ? 'neutral'
                            : good
                              ? 'positive'
                              : 'critical'
                    }
                >
                    {change > 0 ? '+' : ''}
                    {change.toFixed(1)}%
                </Badge>
                vs last month
            </p>
        </Card>
    )
}
