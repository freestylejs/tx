import {
    Field,
    inputXstyle,
    SegmentedControl,
} from '@tx-examples/design-system'
import { useState } from 'react'
import { type Page, Shell } from './components/Shell.js'
import { roseAccent, tealAccent } from './design/accents.js'
import { Invoices } from './pages/Invoices.js'
import { Overview } from './pages/Overview.js'
import { type Accent, Settings } from './pages/Settings.js'
import { type ThemeMode, useThemeMode } from './theme-mode.js'

const ACCENTS = { indigo: null, teal: tealAccent, rose: roseAccent } as const

const search = inputXstyle.style({ width: 'w-full', $sm: { width: 'w-64' } })

export function App() {
    const [page, setPage] = useState<Page>('overview')
    const [mode, setMode] = useThemeMode()
    const [accent, setAccent] = useState<Accent>('indigo')
    const override = ACCENTS[accent]

    return (
        // A theme override applies to everything under its attributes.
        <div {...override?.attrs()} data-testid="app-root">
            <Shell
                page={page}
                onNavigate={setPage}
                toolbar={
                    <>
                        <Field
                            label={<span hidden={true}>Search</span>}
                            type="search"
                            placeholder="Search invoices"
                            xstyle={search}
                        />
                        <SegmentedControl<ThemeMode>
                            label="Color mode"
                            value={mode}
                            onChange={setMode}
                            options={[
                                { value: 'light', label: 'Light' },
                                { value: 'dark', label: 'Dark' },
                                { value: 'system', label: 'System' },
                            ]}
                        />
                    </>
                }
            >
                {page === 'overview' ? <Overview /> : null}
                {page === 'invoices' ? <Invoices /> : null}
                {page === 'settings' ? (
                    <Settings accent={accent} onAccentChange={setAccent} />
                ) : null}
            </Shell>
        </div>
    )
}
