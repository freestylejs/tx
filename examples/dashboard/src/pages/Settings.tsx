import {
    Button,
    Card,
    Field,
    inputXstyle,
    SegmentedControl,
} from '@tx-examples/design-system'
import { type FormEvent, useState } from 'react'
import { tx } from '@tailwind-x/core'

export type Accent = 'indigo' | 'teal' | 'rose'

// The design system's input accepts only what its contract allows: the
// application builds its value with the contract (TX fails the build if the
// style sets any other family). Its width replaces the input's own `w-full`.
const taxIdInput = inputXstyle.style({ fontFamily: 'font-mono', width: 'w-56' })

const styles = tx.create({
    grid: {
        display: 'grid',
        gap: 'gap-6',
        $lg: { gridTemplateColumns: 'grid-cols-2' },
    },
    form: { display: 'grid', gap: 'gap-4' },
    row: {
        display: 'flex',
        alignItems: 'items-center',
        justifyContent: 'justify-between',
        gap: 'gap-4',
    },
    text: { fontSize: 'text-sm', color: 'text-subtle' },
    saved: { fontSize: 'text-sm', color: 'text-positive' },
})

export type SettingsProps = {
    readonly accent: Accent
    readonly onAccentChange: (accent: Accent) => void
}

export function Settings({ accent, onAccentChange }: SettingsProps) {
    const [email, setEmail] = useState('billing@northwind.example')
    const [error, setError] = useState<string>()
    const [saved, setSaved] = useState(false)

    const submit = (event: FormEvent) => {
        event.preventDefault()
        const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)
        setError(
            valid
                ? undefined
                : 'Enter an email address, like billing@company.com.'
        )
        setSaved(valid)
    }

    return (
        <div {...tx.props(styles.grid)}>
            <Card
                title="Workspace"
                description="Shown on invoices and receipts"
            >
                <form
                    noValidate={true}
                    onSubmit={submit}
                    {...tx.props(styles.form)}
                >
                    <Field
                        label="Workspace name"
                        defaultValue="Northwind Traders"
                    />
                    <Field
                        label="Billing email"
                        type="email"
                        value={email}
                        onChange={(event) => {
                            setEmail(event.target.value)
                            setSaved(false)
                        }}
                        hint="Receipts and dunning notices go here."
                        error={error}
                    />
                    <Field
                        label="Tax ID"
                        defaultValue="DE 811 907 980"
                        xstyle={taxIdInput}
                    />
                    <div {...tx.props(styles.row)}>
                        {saved ? (
                            <span {...tx.props(styles.saved)}>Saved</span>
                        ) : (
                            <span />
                        )}
                        <Button type="submit">Save changes</Button>
                    </div>
                </form>
            </Card>
            <div {...tx.props(styles.form)}>
                <Card
                    title="Appearance"
                    description="The accent recolors every brand element in both modes"
                >
                    <div {...tx.props(styles.row)}>
                        <span {...tx.props(styles.text)}>Accent</span>
                        <SegmentedControl<Accent>
                            label="Accent"
                            value={accent}
                            onChange={onAccentChange}
                            options={[
                                { value: 'indigo', label: 'Indigo' },
                                { value: 'teal', label: 'Teal' },
                                { value: 'rose', label: 'Rose' },
                            ]}
                        />
                    </div>
                </Card>
                <Card
                    title="Danger zone"
                    highlighted={true}
                    footer={<Button intent="danger">Close workspace</Button>}
                >
                    <p {...tx.props(styles.text)}>
                        Closing the workspace cancels the subscription and
                        deletes every invoice after 30 days.
                    </p>
                </Card>
            </div>
        </div>
    )
}
