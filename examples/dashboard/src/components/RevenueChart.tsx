import { Card, SegmentedControl } from '@tx-examples/design-system'
import { useState } from 'react'
import { tx } from '@tailwind-x/core'
import { revenue } from '../data.js'
import { appTokens as a } from '../design/tokens.js'

// Bar heights are data: one static `h-(--…)` utility per series, the values
// travel in each bar's style.
const height = tx.css.variable('height', { name: 'bar-height' })

const styles = tx.create({
    plot: {
        display: 'grid',
        gridTemplateColumns: 'grid-cols-12',
        alignItems: 'items-end',
        gap: 'gap-2',
        height: 'h-48',
        padding: 'pt-2',
    },
    column: {
        display: 'flex',
        flexDirection: 'flex-col',
        alignItems: 'items-center',
        gap: 'gap-1.5',
        height: 'h-full',
        justifyContent: 'justify-end',
    },
    bars: {
        display: 'flex',
        alignItems: 'items-end',
        gap: 'gap-0.5',
        width: 'w-full',
        height: 'h-full',
    },
    bar: {
        flex: 'flex-1',
        height: height.ref,
        minHeight: 'min-h-1',
        borderRadius: 'rounded-t-sm',
        backgroundColor: a.color.chartPrimary,
        transitionProperty: 'transition-[height]',
        transitionDuration: 'duration-500',
    },
    previous: { backgroundColor: a.color.chartMuted },
    month: { fontSize: 'text-[11px]', color: 'text-subtle' },
})

type Range = 'quarter' | 'year'

export function RevenueChart() {
    const [range, setRange] = useState<Range>('year')
    const [compare, setCompare] = useState(true)
    const points = range === 'year' ? revenue : revenue.slice(-3)
    const max = Math.max(
        ...points.flatMap((point) => [point.value, point.previous])
    )
    return (
        <Card
            title="Monthly recurring revenue"
            description="Thousands of USD, current and previous year"
            actions={
                <SegmentedControl<Range>
                    label="Range"
                    value={range}
                    onChange={setRange}
                    options={[
                        { value: 'quarter', label: 'Quarter' },
                        { value: 'year', label: 'Year' },
                    ]}
                />
            }
        >
            <label>
                <input
                    type="checkbox"
                    checked={compare}
                    onChange={(event) => setCompare(event.target.checked)}
                />{' '}
                Compare with previous year
            </label>
            <div {...tx.props(styles.plot)} data-testid="revenue-plot">
                {points.map((point) => (
                    <div key={point.month} {...tx.props(styles.column)}>
                        <div {...tx.props(styles.bars)}>
                            {compare ? (
                                <span
                                    title={`${point.month} last year: ${point.previous}k`}
                                    {...tx.props(
                                        styles.bar,
                                        styles.previous,
                                        height.set(
                                            `${(point.previous / max) * 100}%`
                                        )
                                    )}
                                />
                            ) : null}
                            <span
                                data-testid="revenue-bar"
                                title={`${point.month}: ${point.value}k`}
                                {...tx.props(
                                    styles.bar,
                                    height.set(`${(point.value / max) * 100}%`)
                                )}
                            />
                        </div>
                        <span {...tx.props(styles.month)}>{point.month}</span>
                    </div>
                ))}
            </div>
        </Card>
    )
}
