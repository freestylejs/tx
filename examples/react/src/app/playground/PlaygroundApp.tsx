import { useEffect, useMemo, useState } from 'react'
import type {
    ScenarioDefinition,
    SemanticScenario,
    ThemeMode,
} from '../../scenarios/catalog.js'
import { Badge } from '../components/Badge.js'
import { Button } from '../components/Button.js'
import { Card } from '../components/Card.js'
import { Input } from '../components/Input.js'
import { Progress } from '../components/Progress.js'
import { Stack } from '../components/Stack.js'
import { Tooltip } from '../components/Tooltip.js'
import { controlStyles } from '../contracts/control.contract.js'
import { brandTheme } from '../design/brand.theme.js'
import { appTheme } from '../design/theme.js'
import { AppScenario } from '../Scenarios.js'
import { LiveReloadLab } from './LiveReloadLab.js'

const FAMILY_LABELS: Readonly<Record<SemanticScenario, string>> = {
    'static-style-graph': 'Static style graph',
    'dynamic-merge': 'Dynamic merge',
    'dynamic-variable': 'Dynamic variables',
    recipe: 'Recipes',
    'slot-recipe': 'Slot recipes',
    'theme-resources': 'Theme resources',
    'contract-boundary': 'Style contracts',
}
const INITIAL_PROGRESS = 42

export interface PlaygroundAppProps {
    readonly pageInstance: string
    readonly catalog: readonly ScenarioDefinition[]
    readonly scenario: ScenarioDefinition | null
}

function scenarioHref(scenario: ScenarioDefinition): string {
    const path = scenario.entry === 'admin' ? '/admin.html' : '/'
    const url = new URL(path, window.location.origin)
    url.searchParams.set('scenario', scenario.id)
    url.searchParams.set('mode', scenario.mode)
    return `${url.pathname}${url.search}`
}

function ScenarioNavigation({
    catalog,
    current,
}: {
    readonly catalog: readonly ScenarioDefinition[]
    readonly current: string | null
}) {
    const grouped = useMemo(() => {
        const map = new Map<SemanticScenario, ScenarioDefinition[]>()
        for (const scenario of catalog) {
            const group = map.get(scenario.semanticScenario) ?? []
            group.push(scenario)
            map.set(scenario.semanticScenario, group)
        }
        return [...map.entries()]
    }, [catalog])

    return (
        <nav aria-label="Canonical Tailwind-X scenarios" className="space-y-5">
            {grouped.map(([family, scenarios]) => (
                <section key={family}>
                    <h3 className="mb-2 font-semibold text-foreground text-sm">
                        {FAMILY_LABELS[family]}
                    </h3>
                    <div className="flex flex-wrap gap-2">
                        {scenarios.map((scenario) => (
                            <a
                                key={scenario.id}
                                href={scenarioHref(scenario)}
                                aria-current={
                                    current === scenario.id ? 'page' : undefined
                                }
                                className={[
                                    'rounded-full border px-3 py-1.5 font-medium text-xs transition',
                                    current === scenario.id
                                        ? 'border-accent bg-accent text-white'
                                        : 'border-border bg-surface text-muted hover:border-accent hover:text-foreground',
                                ].join(' ')}
                            >
                                {scenario.id}
                            </a>
                        ))}
                    </div>
                </section>
            ))}
        </nav>
    )
}

function ShowcaseOverview({
    appScenarioCount,
    adminScenarioCount,
}: {
    readonly appScenarioCount: number
    readonly adminScenarioCount: number
}) {
    const [counter, setCounter] = useState(0)
    const [progress, setProgress] = useState(INITIAL_PROGRESS)

    return (
        <>
            <div className="grid gap-6 xl:grid-cols-[1.15fr_0.85fr]">
                <section className="space-y-6">
                    <Card
                        tone="brand"
                        size="hero"
                        className="min-h-72"
                        icon={
                            <svg
                                aria-hidden="true"
                                viewBox="0 0 24 24"
                                className="h-5 w-5"
                            >
                                <path d="M4 12h16M12 4v16" />
                            </svg>
                        }
                    >
                        <Badge tone="success">Production host online</Badge>
                        <h2 className="mt-5 font-display font-semibold text-3xl tracking-tight">
                            Compiler-authored styles, residual React values.
                        </h2>
                        <p className="mt-3 max-w-xl text-sm leading-relaxed opacity-90">
                            This page is transformed by the real Tailwind-X
                            Build Session and receives one committed virtual CSS
                            revision from the Vite bridge. No browser-side
                            compiler or manifest interpreter is involved.
                        </p>
                        <div className="mt-6 flex flex-wrap gap-3">
                            <Button
                                data-testid="state-counter"
                                onClick={() => setCounter((value) => value + 1)}
                            >
                                Stateful counter: {counter}
                            </Button>
                            <Tooltip label="This React state is used by the HMR acceptance proof.">
                                <span className="rounded-md border border-white/30 px-3 py-2 text-sm">
                                    Why state matters
                                </span>
                            </Tooltip>
                        </div>
                    </Card>

                    <section className="rounded-panel border border-border bg-surface p-6 shadow-panel">
                        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
                            <div>
                                <p className="font-semibold text-foreground">
                                    Dynamic variables
                                </p>
                                <p className="mt-1 text-muted text-sm">
                                    The compiled variable setter updates an
                                    actual CSS custom property at runtime.
                                </p>
                            </div>
                            <output
                                data-testid="progress-value"
                                className="rounded-full bg-brand-subtle px-3 py-1 font-semibold text-accent text-sm"
                            >
                                {progress}%
                            </output>
                        </div>
                        <Progress value={progress} />
                        <input
                            aria-label="Playground progress"
                            type="range"
                            min="0"
                            max="100"
                            value={progress}
                            onChange={(event) =>
                                setProgress(Number(event.currentTarget.value))
                            }
                            className="mt-5 w-full accent-blue-600"
                        />
                    </section>
                </section>

                <section className="space-y-6">
                    <section className="rounded-panel border border-border bg-surface p-6 shadow-panel">
                        <div className="mb-5 flex items-center justify-between gap-3">
                            <div>
                                <p className="font-semibold">
                                    Component contracts
                                </p>
                                <p className="mt-1 text-muted text-sm">
                                    Recipes, slot recipes, and certified xstyle.
                                </p>
                            </div>
                            <Badge>
                                {appScenarioCount + adminScenarioCount} cases
                            </Badge>
                        </div>
                        <Stack vertical={true}>
                            <Input
                                aria-label="Showcase email"
                                placeholder="name@tailwind-x.dev"
                                xstyle={controlStyles.input}
                            />
                            <Stack>
                                <Button size="sm">Accept</Button>
                                <Button tone="danger" size="sm">
                                    Reject
                                </Button>
                                <Button tone="ghost" size="sm">
                                    Defer
                                </Button>
                            </Stack>
                        </Stack>
                    </section>

                    <section
                        {...brandTheme.attrs()}
                        className="rounded-panel border border-border bg-accent p-6 text-white shadow-panel"
                    >
                        <p className="font-semibold">Theme override boundary</p>
                        <p className="mt-2 text-sm leading-relaxed opacity-90">
                            The nested brand Theme Override changes token
                            projection without creating a second runtime theme
                            system.
                        </p>
                    </section>

                    <section className="grid grid-cols-2 gap-3">
                        <div className="rounded-panel border border-border bg-surface p-4 shadow-panel">
                            <p className="text-muted text-xs uppercase tracking-wider">
                                App entry
                            </p>
                            <p className="mt-2 font-semibold text-2xl">
                                {appScenarioCount}
                            </p>
                        </div>
                        <a
                            href="/admin.html"
                            className="rounded-panel border border-border bg-surface p-4 shadow-panel transition hover:border-accent"
                        >
                            <p className="text-muted text-xs uppercase tracking-wider">
                                Admin entry
                            </p>
                            <p className="mt-2 font-semibold text-2xl">
                                {adminScenarioCount}
                            </p>
                        </a>
                    </section>
                </section>
            </div>
            <LiveReloadLab />
        </>
    )
}

export function PlaygroundApp({
    pageInstance,
    catalog,
    scenario,
}: PlaygroundAppProps) {
    const [ready, setReady] = useState(false)
    const [themeMode, setThemeMode] = useState<ThemeMode>(
        scenario?.mode ?? 'system'
    )
    const appScenarios = useMemo(
        () => catalog.filter((candidate) => candidate.entry === 'app'),
        [catalog]
    )
    const adminCount = catalog.length - appScenarios.length

    useEffect(() => {
        setReady(true)
    }, [])

    return (
        <div
            {...appTheme.attrs(themeMode)}
            data-testid="playground-root"
            data-playground-ready={ready ? 'true' : 'false'}
            data-page-instance={pageInstance}
            data-entry="app"
            data-scenario-id={scenario?.id}
            className="min-h-screen bg-surface text-foreground"
        >
            <header className="border-border border-b bg-surface/95 px-5 py-4 backdrop-blur-md">
                <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-4">
                    <a href="/" className="flex items-center gap-3">
                        <span className="grid h-9 w-9 place-items-center rounded-lg bg-accent font-bold text-white">
                            TX
                        </span>
                        <span>
                            <span className="block font-display font-semibold leading-tight">
                                Tailwind-X
                            </span>
                            <span className="block text-muted text-xs">
                                Live Playground · app entry
                            </span>
                        </span>
                    </a>
                    <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-2 text-muted text-sm">
                            Theme
                            <select
                                aria-label="Playground theme mode"
                                value={themeMode}
                                onChange={(event) =>
                                    setThemeMode(
                                        event.currentTarget.value as ThemeMode
                                    )
                                }
                                className="rounded-md border border-border bg-surface px-3 py-2 text-foreground"
                            >
                                <option value="system">System</option>
                                <option value="light">Light</option>
                                <option value="dark">Dark</option>
                            </select>
                        </label>
                        <a
                            href="/admin.html"
                            className="rounded-md border border-border px-3 py-2 font-medium text-sm hover:border-accent"
                        >
                            Admin entry
                        </a>
                    </div>
                </div>
            </header>

            <main className="mx-auto grid w-full max-w-7xl gap-8 px-5 py-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <section className="min-w-0">
                    <div className="mb-7">
                        <Badge tone={scenario ? 'neutral' : 'success'}>
                            {scenario ? 'Canonical scenario' : 'Live overview'}
                        </Badge>
                        <h1 className="mt-3 font-display font-semibold text-3xl tracking-tight md:text-4xl">
                            {scenario?.id ?? 'Production React/Vite showcase'}
                        </h1>
                        <p className="mt-3 max-w-3xl text-muted leading-relaxed">
                            {scenario
                                ? `${FAMILY_LABELS[scenario.semanticScenario]} · ${scenario.mode} mode · ${scenario.viewport.width}×${scenario.viewport.height} contract viewport.`
                                : 'Explore the real authoring, theme, component, runtime, and host surfaces. Every case in the catalogue is also executed in live and built-production Chromium matrices.'}
                        </p>
                    </div>

                    {scenario ? (
                        <section
                            aria-label={`Scenario ${scenario.id}`}
                            className="min-h-64 overflow-auto rounded-panel border border-border bg-surface shadow-panel"
                        >
                            <AppScenario
                                id={scenario.id}
                                mode={scenario.mode}
                            />
                        </section>
                    ) : (
                        <ShowcaseOverview
                            appScenarioCount={appScenarios.length}
                            adminScenarioCount={adminCount}
                        />
                    )}
                </section>

                <aside className="rounded-panel border border-border bg-surface p-5 shadow-panel lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-auto">
                    <div className="mb-5 flex items-center justify-between gap-3">
                        <div>
                            <h2 className="font-semibold">
                                Scenario catalogue
                            </h2>
                            <p className="mt-1 text-muted text-xs">
                                {appScenarios.length} app cases
                            </p>
                        </div>
                        {scenario ? (
                            <a
                                href="/"
                                className="rounded-md border border-border px-2.5 py-1.5 font-medium text-xs hover:border-accent"
                            >
                                Overview
                            </a>
                        ) : null}
                    </div>
                    <ScenarioNavigation
                        catalog={appScenarios}
                        current={scenario?.id ?? null}
                    />
                </aside>
            </main>
        </div>
    )
}
