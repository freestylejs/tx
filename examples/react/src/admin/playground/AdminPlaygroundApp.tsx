import { useEffect, useMemo, useState } from 'react'
import type { ScenarioDefinition, ThemeMode } from '../../scenarios/catalog.js'
import { AdminPage } from '../AdminPage.js'
import { AdminScenario } from '../Scenarios.js'
import { adminTheme } from '../theme.js'

export interface AdminPlaygroundAppProps {
    readonly pageInstance: string
    readonly catalog: readonly ScenarioDefinition[]
    readonly scenario: ScenarioDefinition | null
}

function hrefFor(scenario: ScenarioDefinition): string {
    const url = new URL('/admin.html', window.location.origin)
    url.searchParams.set('scenario', scenario.id)
    url.searchParams.set('mode', scenario.mode)
    return `${url.pathname}${url.search}`
}

export function AdminPlaygroundApp({
    pageInstance,
    catalog,
    scenario,
}: AdminPlaygroundAppProps) {
    const [ready, setReady] = useState(false)
    const [mode, setMode] = useState<ThemeMode>(scenario?.mode ?? 'system')
    const adminScenarios = useMemo(
        () => catalog.filter((candidate) => candidate.entry === 'admin'),
        [catalog]
    )

    useEffect(() => {
        setReady(true)
    }, [])

    return (
        <div
            {...adminTheme.attrs(mode)}
            data-testid="playground-root"
            data-playground-ready={ready ? 'true' : 'false'}
            data-page-instance={pageInstance}
            data-entry="admin"
            data-scenario-id={scenario?.id}
            className="min-h-screen bg-surface text-foreground"
        >
            <header className="border-border border-b bg-surface px-5 py-4">
                <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4">
                    <a href="/admin.html" className="flex items-center gap-3">
                        <span className="grid h-9 w-9 place-items-center rounded-lg bg-accent font-bold text-white">
                            A
                        </span>
                        <span>
                            <span className="block font-semibold leading-tight">
                                Tailwind-X Admin
                            </span>
                            <span className="block text-xs opacity-70">
                                Independent entry and Theme Family
                            </span>
                        </span>
                    </a>
                    <div className="flex items-center gap-3">
                        <label className="flex items-center gap-2 text-sm">
                            Theme
                            <select
                                aria-label="Admin playground theme mode"
                                value={mode}
                                onChange={(event) =>
                                    setMode(
                                        event.currentTarget.value as ThemeMode
                                    )
                                }
                                className="rounded-md border border-border bg-surface px-3 py-2"
                            >
                                <option value="system">System</option>
                                <option value="light">Light</option>
                                <option value="dark">Dark</option>
                            </select>
                        </label>
                        <a
                            href="/"
                            className="rounded-md border border-border px-3 py-2 font-medium text-sm hover:border-accent"
                        >
                            App entry
                        </a>
                    </div>
                </div>
            </header>

            <main className="mx-auto grid w-full max-w-6xl gap-7 px-5 py-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
                <section className="min-w-0">
                    <p className="font-semibold text-accent text-sm uppercase tracking-wider">
                        {scenario ? 'Canonical scenario' : 'Entry overview'}
                    </p>
                    <h1 className="mt-2 font-semibold text-3xl tracking-tight">
                        {scenario?.id ?? 'Independent admin production entry'}
                    </h1>
                    <p className="mt-3 max-w-2xl text-sm leading-relaxed opacity-75">
                        The admin surface owns a separate CSS entry and root
                        Theme Family while sharing the same transactional
                        Tailwind-X compiler and Vite host contract.
                    </p>
                    <section className="mt-7 overflow-auto rounded-lg border border-border bg-surface shadow-panel">
                        {scenario ? (
                            <AdminScenario
                                id={scenario.id}
                                mode={scenario.mode}
                            />
                        ) : (
                            <AdminPage mode={mode} />
                        )}
                    </section>
                </section>

                <aside className="rounded-lg border border-border bg-surface p-5 shadow-panel lg:sticky lg:top-6 lg:self-start">
                    <div className="mb-4 flex items-center justify-between gap-3">
                        <div>
                            <h2 className="font-semibold">Admin scenarios</h2>
                            <p className="mt-1 text-xs opacity-65">
                                {adminScenarios.length} canonical cases
                            </p>
                        </div>
                        {scenario ? (
                            <a
                                href="/admin.html"
                                className="rounded border border-border px-2 py-1 text-xs hover:border-accent"
                            >
                                Overview
                            </a>
                        ) : null}
                    </div>
                    <nav aria-label="Admin scenarios" className="space-y-2">
                        {adminScenarios.map((candidate) => (
                            <a
                                key={candidate.id}
                                href={hrefFor(candidate)}
                                aria-current={
                                    scenario?.id === candidate.id
                                        ? 'page'
                                        : undefined
                                }
                                className={[
                                    'block rounded-md border px-3 py-2 font-medium text-sm',
                                    scenario?.id === candidate.id
                                        ? 'border-accent bg-accent text-white'
                                        : 'border-border hover:border-accent',
                                ].join(' ')}
                            >
                                {candidate.id}
                            </a>
                        ))}
                    </nav>
                </aside>
            </main>
        </div>
    )
}
