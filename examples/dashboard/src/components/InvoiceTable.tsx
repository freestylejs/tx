import { Avatar, Badge, type BadgeProps } from '@tx-examples/design-system'
import { tx } from '@tailwind-x/core'
import { currency, type Invoice, type InvoiceStatus } from '../data.js'

const STATUS: Record<
    InvoiceStatus,
    { readonly tone: BadgeProps['tone']; readonly label: string }
> = {
    paid: { tone: 'positive', label: 'Paid' },
    open: { tone: 'brand', label: 'Open' },
    overdue: { tone: 'critical', label: 'Overdue' },
    void: { tone: 'neutral', label: 'Void' },
}

const styles = tx.create({
    scroller: { overflow: 'overflow-x-auto' },
    srOnly: { position: 'sr-only' },
    table: {
        width: 'w-full',
        borderCollapse: 'border-collapse',
        fontSize: 'text-sm',
    },
    head: {
        padding: ['px-5', 'py-2.5'],
        textAlign: 'text-left',
        fontSize: 'text-xs',
        fontWeight: 'font-medium',
        textTransform: 'uppercase',
        letterSpacing: 'tracking-wide',
        color: 'text-subtle',
        backgroundColor: 'bg-raised',
        borderWidth: 'border-b',
        borderColor: 'border-line',
    },
    numeric: { textAlign: 'text-right', fontVariantNumeric: 'tabular-nums' },
    row: {
        borderWidth: 'border-b',
        borderColor: 'border-line',
        transitionProperty: 'transition-colors',
        $last: { borderWidth: 'border-b-0' },
        $hover: { backgroundColor: 'bg-raised/60' },
    },
    selected: {
        backgroundColor: 'bg-brand-soft',
        $hover: { backgroundColor: 'bg-brand-soft' },
    },
    cell: { padding: ['px-5', 'py-3'], whiteSpace: 'whitespace-nowrap' },
    compactCell: { padding: ['px-5', 'py-1.5'] },
    customer: { display: 'flex', alignItems: 'items-center', gap: 'gap-2.5' },
    muted: { color: 'text-subtle' },
    voided: { textDecorationLine: 'line-through', color: 'text-subtle' },
})

export type InvoiceTableProps = {
    readonly invoices: readonly Invoice[]
    /** Without `onToggle` the table is read-only and has no selection column. */
    readonly selected?: ReadonlySet<string>
    readonly onToggle?: (id: string) => void
    readonly compact?: boolean
}

export function InvoiceTable({
    invoices,
    selected = new Set(),
    onToggle,
    compact = false,
}: InvoiceTableProps) {
    // One decision, reused by every cell of the table.
    const cell = tx.compose(styles.cell, compact && styles.compactCell)
    return (
        <div {...tx.props(styles.scroller)}>
            <table {...tx.props(styles.table)}>
                <thead>
                    <tr>
                        {onToggle ? (
                            <th {...tx.props(styles.head)}>
                                <span {...tx.props(styles.srOnly)}>Select</span>
                            </th>
                        ) : null}
                        <th {...tx.props(styles.head)}>Invoice</th>
                        <th {...tx.props(styles.head)}>Customer</th>
                        <th {...tx.props(styles.head)}>Issued</th>
                        <th {...tx.props(styles.head)}>Status</th>
                        <th {...tx.props(styles.head, styles.numeric)}>
                            Amount
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {invoices.map((invoice) => {
                        const isSelected = selected.has(invoice.id)
                        const status = STATUS[invoice.status]
                        return (
                            <tr
                                key={invoice.id}
                                data-testid="invoice-row"
                                aria-selected={isSelected}
                                {...tx.props(
                                    styles.row,
                                    isSelected && styles.selected
                                )}
                            >
                                {onToggle ? (
                                    <td {...tx.props(cell)}>
                                        <input
                                            type="checkbox"
                                            aria-label={`Select ${invoice.id}`}
                                            checked={isSelected}
                                            onChange={() =>
                                                onToggle(invoice.id)
                                            }
                                        />
                                    </td>
                                ) : null}
                                <td {...tx.props(cell)}>{invoice.id}</td>
                                <td {...tx.props(cell)}>
                                    <span {...tx.props(styles.customer)}>
                                        <Avatar
                                            name={invoice.customer}
                                            small={true}
                                        />
                                        {invoice.customer}
                                    </span>
                                </td>
                                <td {...tx.props(cell, styles.muted)}>
                                    {invoice.issued}
                                </td>
                                <td {...tx.props(cell)}>
                                    <Badge tone={status.tone} dot={true}>
                                        {status.label}
                                    </Badge>
                                </td>
                                <td
                                    {...tx.props(
                                        cell,
                                        styles.numeric,
                                        invoice.status === 'void' &&
                                            styles.voided
                                    )}
                                >
                                    {currency.format(invoice.amount)}
                                </td>
                            </tr>
                        )
                    })}
                </tbody>
            </table>
        </div>
    )
}
