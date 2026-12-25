import { tx } from '@tailwind-x/core'
import { TEMPLATES } from '../../shared/templates/index.ts'
import { bar, chip, control, field, text } from '../design/styles.js'
import { latestRevision, type State } from '../lib/store.js'

export function TopBar({
    state,
    onTemplate,
    onTailwind,
    onShare,
    onMode,
    shareStatus,
}: {
    readonly state: State
    readonly onTemplate: (id: string) => void
    readonly onTailwind: (version: string) => void
    readonly onShare: () => void
    readonly onMode: (mode: State['uiMode']) => void
    readonly shareStatus: string | null
}) {
    const latest = latestRevision(state.revisions)
    const installed = state.session.installed
    return (
        <header {...tx.props(bar.top)}>
            <div {...tx.props(bar.brand)}>
                <span {...tx.props(bar.mark)} aria-hidden="true">
                    tx
                </span>
                <span>Playground</span>
            </div>
            <span {...tx.props(bar.divider)} />
            <label {...tx.props(bar.label)} htmlFor="template">
                Template
            </label>
            <select
                id="template"
                value={state.templateId}
                onChange={(event) => onTemplate(event.target.value)}
                {...tx.props(field.select)}
            >
                {TEMPLATES.map((template) => (
                    <option key={template.id} value={template.id}>
                        {template.title}
                    </option>
                ))}
            </select>
            <label {...tx.props(bar.label)} htmlFor="tailwind">
                tailwindcss
            </label>
            <select
                id="tailwind"
                value={state.tailwind}
                onChange={(event) => onTailwind(event.target.value)}
                disabled={state.releases.length === 0}
                {...tx.props(field.select)}
            >
                {state.releases.map((release) => (
                    <option key={release.version} value={release.version}>
                        {release.version}
                        {release.roles.length > 0
                            ? ` · ${release.roles.join(' · ')}`
                            : ''}
                    </option>
                ))}
            </select>
            {state.releaseSource === 'tested-only' ? (
                <span
                    className={tx.className(chip({ tone: 'warn' }))}
                    title="The npm registry's release list was not available: only the releases this repository tests are listed"
                >
                    tested releases only
                </span>
            ) : null}
            {installed ? (
                <span
                    className={tx.className(chip({ tone: 'accent' }))}
                    title={`tailwindcss ${installed.tailwindcss} · oxide ${installed.oxide} · vite ${installed.vite}`}
                >
                    oxide {installed.oxide} · vite {installed.vite}
                </span>
            ) : null}
            <span {...tx.props(bar.spacer)} />
            {state.pending ? (
                <span
                    className={tx.className(chip({ tone: 'accent' }))}
                    data-testid="status"
                >
                    building #{state.pending.n}
                </span>
            ) : latest ? (
                <span
                    className={tx.className(
                        chip({
                            tone: latest.status === 'failed' ? 'danger' : 'ok',
                        })
                    )}
                    data-testid="status"
                >
                    #{latest.n} {latest.status} · {Math.round(latest.wallMs)} ms
                </span>
            ) : (
                <span className={tx.className(chip())} data-testid="status">
                    {state.session.status === 'preparing'
                        ? 'preparing'
                        : state.connection}
                </span>
            )}
            {state.engine ? (
                <span
                    {...tx.props(text.mono, text.tertiary)}
                    title={`Engine packed from this checkout (key ${state.engine.key})`}
                >
                    tailwind-x {state.engine.version} · {state.engine.commit}
                    {state.engine.dirty ? '+changes' : ''}
                </span>
            ) : null}
            <span {...tx.props(bar.divider)} />
            <div
                {...tx.props(field.segmented)}
                role="group"
                aria-label="Interface theme"
            >
                {(['system', 'light', 'dark'] as const).map((mode) => (
                    <button
                        key={mode}
                        type="button"
                        aria-pressed={state.uiMode === mode}
                        className={tx.className(
                            control({
                                tone:
                                    state.uiMode === mode
                                        ? 'selected'
                                        : 'ghost',
                            })
                        )}
                        onClick={() => onMode(mode)}
                    >
                        {mode === 'system'
                            ? 'Auto'
                            : mode === 'light'
                              ? 'Light'
                              : 'Dark'}
                    </button>
                ))}
            </div>
            <button
                type="button"
                className={tx.className(control({ tone: 'primary' }))}
                onClick={onShare}
                disabled={Object.keys(state.files).length === 0}
            >
                {shareStatus ?? 'Share'}
            </button>
        </header>
    )
}
