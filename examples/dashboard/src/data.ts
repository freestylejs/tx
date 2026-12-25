export type InvoiceStatus = 'paid' | 'open' | 'overdue' | 'void'

export type Invoice = {
    readonly id: string
    readonly customer: string
    readonly amount: number
    readonly issued: string
    readonly status: InvoiceStatus
}

export const invoices: readonly Invoice[] = [
    {
        id: 'INV-2041',
        customer: 'Acme Logistics',
        amount: 12_400,
        issued: '2026-09-28',
        status: 'paid',
    },
    {
        id: 'INV-2040',
        customer: 'Globex Retail',
        amount: 3_180,
        issued: '2026-09-26',
        status: 'open',
    },
    {
        id: 'INV-2039',
        customer: 'Initech Labs',
        amount: 8_720,
        issued: '2026-09-21',
        status: 'overdue',
    },
    {
        id: 'INV-2038',
        customer: 'Umbrella Health',
        amount: 21_050,
        issued: '2026-09-19',
        status: 'paid',
    },
    {
        id: 'INV-2037',
        customer: 'Stark Mobility',
        amount: 4_300,
        issued: '2026-09-14',
        status: 'void',
    },
    {
        id: 'INV-2036',
        customer: 'Wayne Freight',
        amount: 15_990,
        issued: '2026-09-11',
        status: 'paid',
    },
    {
        id: 'INV-2035',
        customer: 'Hooli Cloud',
        amount: 6_640,
        issued: '2026-09-08',
        status: 'open',
    },
    {
        id: 'INV-2034',
        customer: 'Soylent Foods',
        amount: 2_210,
        issued: '2026-09-02',
        status: 'overdue',
    },
]

/** Monthly recurring revenue, in thousands, oldest first. */
export const revenue: readonly {
    readonly month: string
    readonly value: number
    readonly previous: number
}[] = [
    { month: 'Oct', value: 182, previous: 141 },
    { month: 'Nov', value: 191, previous: 150 },
    { month: 'Dec', value: 214, previous: 162 },
    { month: 'Jan', value: 203, previous: 171 },
    { month: 'Feb', value: 226, previous: 168 },
    { month: 'Mar', value: 241, previous: 179 },
    { month: 'Apr', value: 236, previous: 188 },
    { month: 'May', value: 259, previous: 194 },
    { month: 'Jun', value: 271, previous: 201 },
    { month: 'Jul', value: 268, previous: 207 },
    { month: 'Aug', value: 284, previous: 215 },
    { month: 'Sep', value: 302, previous: 222 },
]

export const usage: readonly {
    readonly label: string
    readonly used: number
}[] = [
    { label: 'API requests', used: 64 },
    { label: 'Seats', used: 81 },
    { label: 'Storage', used: 93 },
]

export const currency = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
})
