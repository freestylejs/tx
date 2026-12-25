import {
    Button,
    Card,
    Dialog,
    SegmentedControl,
} from '@tx-examples/design-system'
import { useState } from 'react'
import { tx } from '@tailwind-x/core'
import { InvoiceTable } from '../components/InvoiceTable.js'
import { currency, type InvoiceStatus, invoices } from '../data.js'

type Filter = 'all' | InvoiceStatus

const styles = tx.create({
    toolbar: {
        display: 'flex',
        flexWrap: 'flex-wrap',
        alignItems: 'items-center',
        gap: 'gap-3',
    },
    summary: { fontSize: 'text-sm', color: 'text-subtle', margin: 'ml-auto' },
    empty: {
        padding: ['px-5', 'py-12'],
        textAlign: 'text-center',
        fontSize: 'text-sm',
        color: 'text-subtle',
    },
    density: {
        display: 'flex',
        alignItems: 'items-center',
        gap: 'gap-2',
        fontSize: 'text-sm',
    },
})

export function Invoices() {
    const [filter, setFilter] = useState<Filter>('all')
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
    const [compact, setCompact] = useState(false)
    const [confirming, setConfirming] = useState(false)
    const [voided, setVoided] = useState<ReadonlySet<string>>(new Set())

    const rows = invoices
        .map((invoice) =>
            voided.has(invoice.id)
                ? { ...invoice, status: 'void' as const }
                : invoice
        )
        .filter((invoice) => filter === 'all' || invoice.status === filter)
    const total = rows
        .filter((row) => selected.has(row.id))
        .reduce((sum, row) => sum + row.amount, 0)

    const toggle = (id: string) =>
        setSelected((current) => {
            const next = new Set(current)
            if (!next.delete(id)) next.add(id)
            return next
        })

    return (
        <>
            <div {...tx.props(styles.toolbar)}>
                <SegmentedControl<Filter>
                    label="Status"
                    value={filter}
                    onChange={setFilter}
                    options={[
                        { value: 'all', label: 'All' },
                        { value: 'open', label: 'Open' },
                        { value: 'overdue', label: 'Overdue' },
                        { value: 'paid', label: 'Paid' },
                        { value: 'void', label: 'Void' },
                    ]}
                />
                <label {...tx.props(styles.density)}>
                    <input
                        type="checkbox"
                        checked={compact}
                        onChange={(event) => setCompact(event.target.checked)}
                    />
                    Compact rows
                </label>
                <p
                    {...tx.props(styles.summary)}
                    data-testid="selection-summary"
                >
                    {selected.size > 0
                        ? `${selected.size} selected · ${currency.format(total)}`
                        : `${rows.length} invoices`}
                </p>
                <Button
                    intent="danger"
                    size="sm"
                    disabled={selected.size === 0}
                    onClick={() => setConfirming(true)}
                >
                    Void selected
                </Button>
            </div>
            <Card padding="flush">
                {rows.length > 0 ? (
                    <InvoiceTable
                        invoices={rows}
                        selected={selected}
                        onToggle={toggle}
                        compact={compact}
                    />
                ) : (
                    <p {...tx.props(styles.empty)}>
                        No invoices match this filter.
                    </p>
                )}
            </Card>
            <Dialog
                open={confirming}
                onClose={() => setConfirming(false)}
                title="Void invoices"
                description={`Void ${selected.size} invoice${selected.size === 1 ? '' : 's'}? Customers are notified and the amounts leave receivables.`}
                actions={
                    <>
                        <Button
                            intent="secondary"
                            onClick={() => setConfirming(false)}
                        >
                            Cancel
                        </Button>
                        <Button
                            intent="danger"
                            onClick={() => {
                                setVoided(
                                    (current) =>
                                        new Set([...current, ...selected])
                                )
                                setSelected(new Set())
                                setConfirming(false)
                            }}
                        >
                            Void invoices
                        </Button>
                    </>
                }
            />
        </>
    )
}
