import { type ReactNode, useState } from 'react'
import { tx } from '@tailwind-x/core'
import type { ThemeMode } from '../scenarios/catalog.js'
import { Badge } from './components/Badge.js'
import { Button } from './components/Button.js'
import { Card } from './components/Card.js'
import { Input } from './components/Input.js'
import { Modal } from './components/Modal.js'
import { Progress } from './components/Progress.js'
import { Stack } from './components/Stack.js'
import { ThemeToggle } from './components/ThemeToggle.js'
import { Tooltip } from './components/Tooltip.js'
import {
    controlInteractive,
    controlStyles,
} from './contracts/control.contract.js'
import { brandTheme } from './design/brand.theme.js'
import { appTheme } from './design/theme.js'
import { field } from './styles/field.js'
import { icon } from './styles/icon.js'

const pseudoProbe = tx.style({
    display: 'inline-flex',
    gap: 'gap-2',
    padding: 'p-2',
    borderRadius: 'rounded-md',
    backgroundColor: 'bg-slate-100',
    $before: {
        backgroundColor: 'bg-blue-500',
        color: 'text-white',
        padding: 'p-1',
    },
    $after: {
        backgroundColor: 'bg-green-500',
        color: 'text-white',
        padding: 'p-1',
    },
})

const shell = tx.style({
    minHeight: 'min-h-48',
    padding: 'p-6',
    backgroundColor: 'bg-surface',
    color: 'text-foreground',
})

function ThemeFrame({
    mode,
    children,
}: {
    readonly mode: ThemeMode
    readonly children: ReactNode
}) {
    return (
        <section {...appTheme.attrs(mode)} {...tx.props(shell)}>
            {children}
        </section>
    )
}

function StaticBoard({ mode }: { readonly mode: ThemeMode }) {
    return (
        <ThemeFrame mode={mode}>
            <div
                data-scenario="static-board"
                className="app-only-sentinel grid w-[36rem] grid-cols-2 gap-4 rounded-panel border border-border bg-surface p-6 text-foreground shadow-panel"
            >
                <Button>Primary</Button>
                <Badge tone="success">Ready</Badge>
                <Stack
                    vertical={true}
                    className="rounded-md bg-brand-subtle p-2"
                >
                    <span>One</span>
                    <span>Two</span>
                </Stack>
                <Input
                    aria-label="Static email"
                    placeholder="Email"
                    xstyle={controlStyles.input}
                />
                <Card
                    tone="brand"
                    size="hero"
                    icon={
                        <svg viewBox="0 0 24 24" className="h-4 w-4">
                            <path d="M4 12h16M12 4v16" />
                        </svg>
                    }
                >
                    <strong>Card</strong>
                </Card>
                <Tooltip label="Tooltip content">
                    <span>Hover</span>
                </Tooltip>
            </div>
        </ThemeFrame>
    )
}

function BadgeScenario() {
    return (
        <ThemeFrame mode="light">
            <Badge data-scenario="badge-target">Default badge</Badge>
        </ThemeFrame>
    )
}

function StackScenario({
    useDefault = false,
}: {
    readonly useDefault?: boolean
}) {
    const [vertical, setVertical] = useState(false)
    const stack = useDefault ? (
        <Stack
            data-scenario="stack-target"
            className="w-64 rounded-md border border-border p-3"
        >
            <span className="rounded bg-blue-100 p-2">A</span>
            <span className="rounded bg-green-100 p-2">B</span>
        </Stack>
    ) : (
        <Stack
            data-scenario="stack-target"
            vertical={vertical}
            className="w-64 rounded-md border border-border p-3"
        >
            <span className="rounded bg-blue-100 p-2">A</span>
            <span className="rounded bg-green-100 p-2">B</span>
        </Stack>
    )
    return (
        <ThemeFrame mode="light">
            {useDefault ? null : (
                <button
                    type="button"
                    data-scenario="stack-toggle"
                    className="mb-3 rounded-md bg-blue-600 px-3 py-1 text-white"
                    onClick={() => setVertical(true)}
                >
                    Vertical
                </button>
            )}
            {stack}
        </ThemeFrame>
    )
}

function ProgressScenario({ initial }: { readonly initial: number }) {
    const [value, setValue] = useState(initial)
    return (
        <ThemeFrame mode="light">
            <div className="w-80 rounded-md border border-border p-4">
                <Progress
                    value={value}
                    trackProps={{ 'data-scenario': 'progress-track' }}
                    fillProps={{ 'data-scenario': 'progress-fill' }}
                />
                <button
                    type="button"
                    data-scenario="progress-update"
                    className="mt-3 rounded bg-blue-600 px-3 py-1 text-white"
                    onClick={() => setValue(73)}
                >
                    Set 73
                </button>
            </div>
        </ThemeFrame>
    )
}

function ButtonScenario({
    tone,
    size,
    disabled = false,
    useDefaults = false,
}: {
    readonly tone?: 'brand' | 'danger' | 'ghost'
    readonly size?: 'sm' | 'md'
    readonly disabled?: boolean
    readonly useDefaults?: boolean
}) {
    const button = useDefaults ? (
        <Button data-scenario="button-target">Action</Button>
    ) : (
        <Button
            data-scenario="button-target"
            {...(tone ? { tone } : {})}
            {...(size ? { size } : {})}
            disabled={disabled}
        >
            Action
        </Button>
    )
    return <ThemeFrame mode="light">{button}</ThemeFrame>
}

function CardScenario({
    tone,
    size,
    highlightIcon = false,
    useDefaults = false,
    withIcon = true,
}: {
    readonly tone?: 'brand' | 'neutral'
    readonly size?: 'standard' | 'hero'
    readonly highlightIcon?: boolean
    readonly useDefaults?: boolean
    readonly withIcon?: boolean
}) {
    const glyph = withIcon ? (
        <svg viewBox="0 0 24 24" className="h-5 w-5">
            <path d="M4 12h16M12 4v16" />
        </svg>
    ) : undefined
    const card = useDefaults ? (
        <Card data-scenario="card-target" className="w-80">
            <h2 className="font-semibold text-xl">Scenario card</h2>
            <p className="mt-1 text-sm">Slot recipe content</p>
        </Card>
    ) : (
        <Card
            data-scenario="card-target"
            {...(tone ? { tone } : {})}
            {...(size ? { size } : {})}
            highlightIcon={highlightIcon}
            {...(glyph
                ? {
                      icon: glyph,
                      iconProps: {
                          'data-scenario': 'card-icon',
                      },
                  }
                : {})}
            className="w-80"
        >
            <h2 className="font-semibold text-xl">Scenario card</h2>
            <p className="mt-1 text-sm">Slot recipe content</p>
        </Card>
    )
    return <ThemeFrame mode="light">{card}</ThemeFrame>
}

function ThemeToggleScenario() {
    return (
        <ThemeFrame mode="light">
            <ThemeToggle
                buttonProps={{ 'data-scenario': 'theme-toggle-component' }}
            />
        </ThemeFrame>
    )
}

function ThemeScenario({
    mode,
    override = false,
}: {
    readonly mode: ThemeMode
    readonly override?: boolean
}) {
    const panel = (
        <div
            data-scenario={override ? 'theme-override' : 'theme-panel'}
            className="w-80 rounded-panel border border-border bg-accent p-6 text-white shadow-panel"
        >
            Theme panel
        </div>
    )
    return (
        <ThemeFrame mode={mode}>
            {override ? <div {...brandTheme.attrs()}>{panel}</div> : panel}
        </ThemeFrame>
    )
}

function LiveThemeScenario() {
    const [mode, setMode] = useState<ThemeMode>('light')
    return (
        <ThemeFrame mode={mode}>
            <div
                data-scenario="theme-panel"
                className="w-80 rounded-panel border border-border bg-accent p-6 text-white shadow-panel"
            >
                Live theme
            </div>
            <button
                type="button"
                data-scenario="theme-toggle"
                className="mt-3 rounded bg-slate-900 px-3 py-1 text-white"
                onClick={() => setMode('dark')}
            >
                Dark
            </button>
        </ThemeFrame>
    )
}

function InputScenario({
    contract = 'style',
    disabled = false,
}: {
    readonly contract?: 'none' | 'style' | 'accepted'
    readonly disabled?: boolean
}) {
    const xstyle =
        contract === 'none'
            ? undefined
            : contract === 'accepted'
              ? controlInteractive
              : controlStyles.input
    return (
        <ThemeFrame mode="light">
            <Input
                data-scenario="input-target"
                aria-label="Scenario input"
                placeholder="Email address"
                disabled={disabled}
                {...(xstyle ? { xstyle } : {})}
                className="w-80"
            />
        </ThemeFrame>
    )
}

function TooltipScenario() {
    return (
        <ThemeFrame mode="light">
            <Tooltip
                label="Helpful content"
                groupProps={{ 'data-scenario': 'tooltip-group' }}
                contentProps={{ 'data-scenario': 'tooltip-content' }}
            >
                <span className="rounded bg-slate-100 px-3 py-2">Hover me</span>
            </Tooltip>
        </ThemeFrame>
    )
}

function ModalScenario({
    initial,
    useDefault = false,
}: {
    readonly initial?: boolean
    readonly useDefault?: boolean
}) {
    const [open, setOpen] = useState(initial ?? false)
    const modal = useDefault ? (
        <Modal panelProps={{ 'data-scenario': 'modal-panel' }}>
            Modal content
        </Modal>
    ) : (
        <Modal open={open} panelProps={{ 'data-scenario': 'modal-panel' }}>
            Modal content
        </Modal>
    )
    return (
        <ThemeFrame mode="light">
            {useDefault ? null : (
                <button
                    type="button"
                    data-scenario="modal-toggle"
                    className="rounded bg-blue-600 px-3 py-1 text-white"
                    onClick={() => setOpen(true)}
                >
                    Open
                </button>
            )}
            {modal}
        </ThemeFrame>
    )
}

function PeerScenario() {
    const [checked, setChecked] = useState(false)
    return (
        <ThemeFrame mode="light">
            <div className="flex items-center gap-3">
                <input
                    data-scenario="peer-checkbox"
                    type="checkbox"
                    className="peer h-4 w-4"
                    checked={checked}
                    onChange={(event) =>
                        setChecked(event.currentTarget.checked)
                    }
                />
                <span data-scenario="peer-label" {...tx.props(field.label)}>
                    Peer label
                </span>
                {/* Plain Tailwind classes beside tx styles reach the entry CSS. */}
                <span className="sr-only content-auto peer-checked:opacity-100">
                    Peer checked state
                </span>
            </div>
        </ThemeFrame>
    )
}

function PseudoScenario() {
    return (
        <ThemeFrame mode="light">
            <span
                data-scenario="pseudo-target"
                {...tx.props(pseudoProbe)}
                className={`${tx.className(pseudoProbe)} before:scenario-before-content after:scenario-after-content`}
            >
                center
            </span>
        </ThemeFrame>
    )
}

function ChildSvgScenario() {
    return (
        <ThemeFrame mode="light">
            <span {...tx.props(icon)}>
                <svg
                    data-scenario="child-svg"
                    viewBox="0 0 24 24"
                    aria-label="Child SVG"
                >
                    <path d="M4 12h16M12 4v16" />
                </svg>
            </span>
        </ThemeFrame>
    )
}

export function AppScenario({
    id,
    mode,
}: {
    readonly id: string
    readonly mode: ThemeMode
}) {
    switch (id) {
        case 'static-board-light':
        case 'static-board-dark':
        case 'hydration-app':
            return (
                <div data-scenario="hydration-root">
                    <StaticBoard mode={mode} />
                </div>
            )
        case 'badge-default':
            return <BadgeScenario />
        case 'stack-default':
            return <StackScenario useDefault={true} />
        case 'stack-horizontal':
        case 'stack-vertical':
            return <StackScenario />
        case 'progress-zero':
            return <ProgressScenario initial={0} />
        case 'progress-thirty-seven':
            return <ProgressScenario initial={37} />
        case 'progress-hundred':
            return <ProgressScenario initial={100} />
        case 'progress-live-update':
            return <ProgressScenario initial={37} />
        case 'button-default':
            return <ButtonScenario useDefaults={true} />
        case 'button-brand':
        case 'button-hover':
        case 'button-active':
            return <ButtonScenario tone="brand" size="md" />
        case 'button-danger-compound':
            return <ButtonScenario tone="danger" size="md" />
        case 'button-ghost':
            return <ButtonScenario tone="ghost" size="md" />
        case 'button-disabled':
            return <ButtonScenario tone="brand" size="md" disabled={true} />
        case 'card-default':
            return <CardScenario useDefaults={true} withIcon={false} />
        case 'card-neutral-standard':
            return <CardScenario tone="neutral" size="standard" />
        case 'card-icon-override':
            return (
                <CardScenario
                    tone="neutral"
                    size="standard"
                    highlightIcon={true}
                />
            )
        case 'card-brand-hero':
        case 'card-responsive-mobile':
        case 'card-responsive-sm':
        case 'card-responsive-lg':
        case 'card-responsive-xl':
        case 'card-responsive-2xl':
            return <CardScenario tone="brand" size="hero" />
        case 'theme-toggle-default':
            return <ThemeToggleScenario />
        case 'theme-light':
        case 'theme-dark':
        case 'theme-system-light':
        case 'theme-system-dark':
            return <ThemeScenario mode={mode} />
        case 'theme-override-light':
        case 'theme-override-dark':
            return <ThemeScenario mode={mode} override={true} />
        case 'theme-live-update':
            return <LiveThemeScenario />
        case 'input-no-xstyle':
            return <InputScenario contract="none" />
        case 'input-contract-style':
        case 'input-placeholder-shown':
        case 'input-focus':
        case 'input-focus-visible':
            return <InputScenario />
        case 'input-contract-interactive':
            return <InputScenario contract="accepted" />
        case 'input-disabled':
            return <InputScenario disabled={true} />
        case 'tooltip-group-hover':
            return <TooltipScenario />
        case 'modal-closed':
            return <ModalScenario useDefault={true} />
        case 'modal-live-update':
            return <ModalScenario initial={false} />
        case 'modal-open':
            return <ModalScenario initial={true} />
        case 'peer-checked':
            return <PeerScenario />
        case 'pseudo-before':
        case 'pseudo-after':
            return <PseudoScenario />
        case 'child-svg':
            return <ChildSvgScenario />
        default:
            throw new Error(`Unsupported app scenario ${id}`)
    }
}
