import { useEffect, useRef } from 'react'
import { tx } from '@tailwind-x/core'
import {
    artboardWidth,
    bar,
    chip,
    control,
    field,
    text,
} from '../design/styles.js'
import { tokens } from '../design/tokens.js'
import { latestRevision, type State, type Viewport } from '../lib/store.js'

const canvas = tx.create({
    stage: {
        position: 'relative',
        display: 'flex',
        flexDirection: 'flex-col',
        alignItems: 'items-center',
        flexGrow: 'grow',
        minHeight: 'min-h-0',
        overflow: 'overflow-auto',
        padding: 'p-6',
        gap: 'gap-2',
    },
    caption: {
        display: 'flex',
        alignItems: 'items-center',
        gap: 'gap-2',
        width: artboardWidth.ref,
        maxWidth: 'max-w-full',
        color: tokens.color.inkTertiary,
        fontSize: tokens.text.caption,
        fontWeight: tokens.fontWeight.label,
    },
    artboard: {
        position: 'relative',
        width: artboardWidth.ref,
        maxWidth: 'max-w-full',
        flexGrow: 'grow',
        minHeight: 'min-h-64',
        borderRadius: 'rounded-sm',
        backgroundColor: 'bg-white',
        boxShadow: tokens.shadow.artboard,
        overflow: 'overflow-hidden',
    },
    frame: {
        position: 'absolute',
        inset: 'inset-0',
        width: 'w-full',
        height: 'h-full',
        borderWidth: 'border-0',
    },
    veil: {
        position: 'absolute',
        inset: 'inset-0',
        display: 'grid',
        placeContent: 'place-content-center',
        gap: 'gap-2',
        padding: 'p-6',
        textAlign: 'text-center',
        backgroundColor: tokens.color.paper,
        color: tokens.color.inkSecondary,
        fontSize: tokens.text.body,
    },
    console: {
        display: 'flex',
        flexDirection: 'flex-col',
        height: 'h-40',
        flexShrink: 'shrink-0',
        borderWidth: 'border-t',
        borderColor: tokens.color.hairline,
        backgroundColor: tokens.color.paper,
    },
    lines: {
        overflow: 'overflow-y-auto',
        flexGrow: 'grow',
        padding: 'py-1',
        fontFamily: tokens.font.mono,
        fontSize: tokens.text.caption,
    },
    line: {
        display: 'flex',
        gap: 'gap-2',
        padding: ['px-3', 'py-0.5'],
        borderWidth: 'border-b',
        borderColor: tokens.color.hairline,
        color: tokens.color.inkSecondary,
        whiteSpace: 'whitespace-pre-wrap',
        overflowWrap: 'wrap-break-word',
    },
    lineError: {
        color: tokens.color.danger,
        backgroundColor: tokens.color.dangerSoft,
    },
    lineWarn: {
        color: tokens.color.warn,
        backgroundColor: tokens.color.warnSoft,
    },
    lineHmr: { color: tokens.color.accentInk },
    lineSystem: { color: tokens.color.inkTertiary },
    time: { color: tokens.color.inkTertiary, flexShrink: 'shrink-0' },
})

const VIEWPORTS: readonly {
    readonly value: Viewport
    readonly label: string
}[] = [
    { value: 'fill', label: 'Fill' },
    { value: 375, label: '375' },
    { value: 768, label: '768' },
    { value: 1280, label: '1280' },
]

export function Preview({
    state,
    onViewport,
    onScheme,
    onReload,
    onClearConsole,
}: {
    readonly state: State
    readonly onViewport: (viewport: Viewport) => void
    readonly onScheme: (scheme: 'light' | 'dark') => void
    readonly onReload: () => void
    readonly onClearConsole: () => void
}) {
    const lines = useRef<HTMLDivElement>(null)
    useEffect(() => {
        lines.current?.scrollTo({ top: lines.current.scrollHeight })
    }, [state.console])

    const { session } = state
    const width = state.viewport === 'fill' ? '100%' : `${state.viewport}px`
    const latest = latestRevision(state.revisions)
    const errors = state.console.filter((line) => line.level === 'error').length

    return (
        <>
            <div {...tx.props(bar.pane)}>
                <span {...tx.props(bar.label)}>Preview</span>
                <span {...tx.props(bar.spacer)} />
                <div
                    {...tx.props(field.segmented)}
                    role="group"
                    aria-label="Viewport width"
                >
                    {VIEWPORTS.map((viewport) => (
                        <button
                            key={viewport.value}
                            type="button"
                            aria-pressed={state.viewport === viewport.value}
                            className={tx.className(
                                control({
                                    tone:
                                        state.viewport === viewport.value
                                            ? 'selected'
                                            : 'ghost',
                                })
                            )}
                            onClick={() => onViewport(viewport.value)}
                        >
                            {viewport.label}
                        </button>
                    ))}
                </div>
                <div
                    {...tx.props(field.segmented)}
                    role="group"
                    aria-label="Preview color scheme"
                >
                    {(['light', 'dark'] as const).map((scheme) => (
                        <button
                            key={scheme}
                            type="button"
                            aria-pressed={state.scheme === scheme}
                            className={tx.className(
                                control({
                                    tone:
                                        state.scheme === scheme
                                            ? 'selected'
                                            : 'ghost',
                                })
                            )}
                            onClick={() => onScheme(scheme)}
                        >
                            {scheme === 'light' ? 'Light' : 'Dark'}
                        </button>
                    ))}
                </div>
                <button
                    type="button"
                    title="Reload the preview"
                    aria-label="Reload the preview"
                    className={tx.className(
                        control({ tone: 'ghost', shape: 'icon' })
                    )}
                    onClick={onReload}
                    disabled={!session.previewUrl}
                >
                    ↻
                </button>
                {session.previewUrl ? (
                    <a
                        href={session.previewUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="Open the dev server in a new tab"
                        className={tx.className(
                            control({ tone: 'ghost', shape: 'icon' })
                        )}
                    >
                        ↗
                    </a>
                ) : null}
            </div>
            <div {...tx.props(canvas.stage, artboardWidth.set(width))}>
                <div {...tx.props(canvas.caption)}>
                    <span>App</span>
                    <span>·</span>
                    <span {...tx.props(text.tabular)}>
                        {state.viewport === 'fill'
                            ? 'fill'
                            : `${state.viewport}px`}
                    </span>
                    <span>·</span>
                    <span>{state.scheme}</span>
                    <span {...tx.props(bar.spacer)} />
                    {session.previewUrl ? (
                        <span {...tx.props(text.mono)}>
                            {new URL(session.previewUrl).host}
                        </span>
                    ) : null}
                </div>
                <div {...tx.props(canvas.artboard)}>
                    {session.previewUrl && state.project ? (
                        <iframe
                            key={`${session.generation}:${state.previewReloads}`}
                            title="Preview of the project"
                            data-testid="preview"
                            src={session.previewUrl}
                            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
                            style={{ colorScheme: state.scheme }}
                            {...tx.props(canvas.frame)}
                        />
                    ) : null}
                    {session.previewUrl && state.project ? null : (
                        <div {...tx.props(canvas.veil)}>
                            {session.status === 'error' ||
                            latest?.status === 'failed' ? (
                                <>
                                    <strong {...tx.props(text.strong)}>
                                        The first build failed
                                    </strong>
                                    <span>
                                        Fix the diagnostic: the dev server is up
                                        and serves the first build that commits.
                                    </span>
                                </>
                            ) : (
                                <>
                                    <strong {...tx.props(text.strong)}>
                                        Starting a dev server
                                    </strong>
                                    <span {...tx.props(text.mono)}>
                                        {session.progress || 'connecting'}
                                    </span>
                                </>
                            )}
                        </div>
                    )}
                </div>
            </div>
            <div {...tx.props(canvas.console)} data-testid="console">
                <div {...tx.props(bar.pane)}>
                    <span {...tx.props(bar.label)}>Console</span>
                    {errors > 0 ? (
                        <span
                            className={tx.className(chip({ tone: 'danger' }))}
                        >
                            {errors} errors
                        </span>
                    ) : null}
                    <span {...tx.props(bar.spacer)} />
                    <button
                        type="button"
                        className={tx.className(control({ tone: 'ghost' }))}
                        onClick={onClearConsole}
                    >
                        Clear
                    </button>
                </div>
                <div
                    ref={lines}
                    {...tx.props(canvas.lines)}
                    role="log"
                    aria-live="polite"
                >
                    {state.console.map((line) => (
                        <div
                            key={line.id}
                            {...tx.props(
                                canvas.line,
                                line.level === 'error' && canvas.lineError,
                                line.level === 'warn' && canvas.lineWarn,
                                line.level === 'hmr' && canvas.lineHmr,
                                line.level === 'system' && canvas.lineSystem
                            )}
                        >
                            <span {...tx.props(canvas.time)}>
                                {new Date(line.at).toLocaleTimeString([], {
                                    hour12: false,
                                })}
                            </span>
                            <span>
                                {line.level === 'hmr'
                                    ? `[hmr] ${line.text}`
                                    : line.text}
                            </span>
                        </div>
                    ))}
                </div>
            </div>
        </>
    )
}
