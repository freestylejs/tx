import { useEffect, useState } from 'react'
import { tx } from '@tailwind-x/core'
import { chip, row, section, text } from '../../design/styles.js'
import type { State } from '../../lib/store.js'
import { CodeView } from '../CodeView.js'
import type { InspectorProps } from '../Inspector.js'
import { layout } from './layout.js'

/** A module's residual JavaScript, as the dev server transforms it (`server.transformRequest`). */
export function JsTab({
    state,
    dark,
    send,
}: {
    readonly state: State
    readonly dark: boolean
    readonly send: InspectorProps['send']
}) {
    const modules = Object.keys(state.files).filter(
        (file) => /\.[cm]?[jt]sx?$/u.test(file) && file.startsWith('src/')
    )
    const [file, setFile] = useState<string | null>(null)
    const current =
        file && modules.includes(file)
            ? file
            : modules.includes(state.open)
              ? state.open
              : modules[0]
    const view = current ? state.modules[current] : undefined
    const committed = state.revisions.find(
        (revision) => revision.status === 'committed'
    )?.n
    useEffect(() => {
        if (current && !view && state.session.previewUrl)
            send({ v: 1, type: 'module.get', file: current })
    }, [current, view, send, state.session.previewUrl, committed])
    const runtimeImport = view?.code
        ? /@tailwind-x\/runtime/u.test(view.code)
        : null
    const authored = view
        ? (view.source.match(/\btx\.\w+\(/gu) ?? []).length
        : 0
    return (
        <div {...tx.props(layout.split)} data-testid="js">
            <div {...tx.props(layout.side)}>
                <div {...tx.props(section.heading)}>
                    <span>Modules</span>
                </div>
                {modules.map((candidate) => (
                    <button
                        key={candidate}
                        type="button"
                        className={tx.className(
                            row({
                                state:
                                    candidate === current ? 'active' : 'idle',
                            })
                        )}
                        onClick={() => setFile(candidate)}
                    >
                        <span {...tx.props(text.truncate)}>{candidate}</span>
                    </button>
                ))}
            </div>
            <div {...tx.props(layout.main)}>
                <div {...tx.props(layout.facts)}>
                    <span {...tx.props(text.mono)}>{current ?? '—'}</span>
                    {view ? (
                        <span className={tx.className(chip())}>
                            {authored} tx calls authored
                        </span>
                    ) : null}
                    {runtimeImport === null ? null : runtimeImport ? (
                        <span
                            className={tx.className(chip({ tone: 'accent' }))}
                            title="Dynamic values keep a small runtime import"
                        >
                            imports @tailwind-x/runtime
                        </span>
                    ) : (
                        <span
                            className={tx.className(chip({ tone: 'ok' }))}
                            title="Every tx call folded to static strings"
                        >
                            static, no runtime import
                        </span>
                    )}
                </div>
                {view?.error ? (
                    <div {...tx.props(layout.empty)}>{view.error}</div>
                ) : view?.code ? (
                    <CodeView
                        value={view.code}
                        language="javascript"
                        dark={dark}
                        label="Residual JavaScript"
                    />
                ) : (
                    <div {...tx.props(layout.empty)}>
                        Residual JavaScript appears after the dev server
                        transforms the module.
                    </div>
                )}
            </div>
        </div>
    )
}
