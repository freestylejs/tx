import { Card, Progress } from '@tx-examples/design-system'
import { tx } from '@tailwind-x/core'
import { InvoiceTable } from '../components/InvoiceTable.js'
import { RevenueChart } from '../components/RevenueChart.js'
import { StatCard } from '../components/StatCard.js'
import { invoices, usage } from '../data.js'

const styles = tx.create({
    stats: {
        display: 'grid',
        gap: 'gap-4',
        $sm: { gridTemplateColumns: 'grid-cols-2' },
        $xl: { gridTemplateColumns: 'grid-cols-4' },
    },
    split: {
        display: 'grid',
        gap: 'gap-6',
        $lg: { gridTemplateColumns: 'grid-cols-[2fr_1fr]' },
    },
    meters: { display: 'grid', gap: 'gap-4' },
    meterLabel: {
        display: 'flex',
        justifyContent: 'justify-between',
        margin: 'mb-1.5',
        fontSize: 'text-sm',
    },
    meterValue: { color: 'text-subtle', fontVariantNumeric: 'tabular-nums' },
})

export function Overview() {
    return (
        <>
            <section aria-label="Key metrics" {...tx.props(styles.stats)}>
                <StatCard label="MRR" value="$302k" change={6.3} />
                <StatCard label="Active customers" value="1,284" change={2.1} />
                <StatCard
                    label="Churn"
                    value="1.9%"
                    change={-0.4}
                    risingIsGood={false}
                />
                <StatCard
                    label="Overdue"
                    value="$10.9k"
                    change={12.5}
                    risingIsGood={false}
                />
            </section>
            <div {...tx.props(styles.split)}>
                <RevenueChart />
                <Card title="Plan usage" description="Resets on October 31">
                    <div {...tx.props(styles.meters)}>
                        {usage.map((meter) => (
                            <div key={meter.label}>
                                <p {...tx.props(styles.meterLabel)}>
                                    {meter.label}
                                    <span {...tx.props(styles.meterValue)}>
                                        {meter.used}%
                                    </span>
                                </p>
                                <Progress
                                    value={meter.used}
                                    label={meter.label}
                                />
                            </div>
                        ))}
                    </div>
                </Card>
            </div>
            <Card title="Recent invoices" padding="flush">
                <InvoiceTable invoices={invoices.slice(0, 4)} />
            </Card>
        </>
    )
}
