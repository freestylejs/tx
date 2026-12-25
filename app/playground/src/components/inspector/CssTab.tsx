import { useEffect, useMemo, useState } from 'react'
import { tx } from '@tailwind-x/core'
import { bar, chip, row, section, text } from '../../design/styles.js'
import {
    compressedBytes,
    formatBytes,
    splitLayers,
} from '../../lib/css_layers.js'
import type { State } from '../../lib/store.js'
import type { InspectorProps } from '../Inspector.js'
import { CodeView } from '../CodeView.js'
import { layout } from './layout.js'

/** The committed entry CSS, beside the CSS Vite actually delivers for the entry. */
export function CssTab({
    state,
    dark,
    send,
}: {
    readonly state: State
    readonly dark: boolean
    readonly send: InspectorProps['send']
}) {
    const entries = state.project?.entries ?? []
    const [entryId, setEntryId] = useState<string | null>(null)
    const entry =
        entries.find((candidate) => candidate.entryId === entryId) ?? entries[0]
    const css = entry ? state.css[entry.entryId] : undefined
    const [gzip, setGzip] = useState<number | null>(null)
    useEffect(() => {
        if (entry && !css && state.session.previewUrl)
            send({ v: 1, type: 'css.get', entryId: entry.entryId })
    }, [entry, css, send, state.session.previewUrl])
    useEffect(() => {
        setGzip(null)
        if (css) void compressedBytes(css.committed).then(setGzip)
    }, [css])
    const layers = useMemo(() => (css ? splitLayers(css.committed) : []), [css])
    if (!entry)
        return (
            <div {...tx.props(layout.empty)}>
                CSS appears after the first committed build.
            </div>
        )
    const same = css
        ? css.delivered === css.committed && css.served === css.committed
        : null
    return (
        <div {...tx.props(layout.split)} data-testid="css">
            <div {...tx.props(layout.side)}>
                <div {...tx.props(section.heading)}>
                    <span>Entries</span>
                </div>
                {entries.map((candidate) => (
                    <button
                        key={candidate.entryId}
                        type="button"
                        className={tx.className(
                            row({
                                state:
                                    candidate.entryId === entry.entryId
                                        ? 'active'
                                        : 'idle',
                            })
                        )}
                        onClick={() => setEntryId(candidate.entryId)}
                    >
                        <span>{candidate.entryId}</span>
                        <span {...tx.props(bar.spacer)} />
                        <span {...tx.props(layout.num)}>
                            {formatBytes(candidate.cssBytes)}
                        </span>
                    </button>
                ))}
                <div {...tx.props(section.heading)}>
                    <span>Layers</span>
                </div>
                <table {...tx.props(layout.table)}>
                    <tbody>
                        {layers.map((layer) => (
                            <tr key={layer.name}>
                                <td {...tx.props(layout.td)}>{layer.name}</td>
                                <td {...tx.props(layout.td, layout.num)}>
                                    {layer.rules}
                                </td>
                                <td {...tx.props(layout.td, layout.num)}>
                                    {formatBytes(layer.bytes)}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <div {...tx.props(layout.main)}>
                <div {...tx.props(layout.facts)}>
                    <span {...tx.props(text.mono)}>{entry.cssEntry}</span>
                    <span className={tx.className(chip())}>
                        {formatBytes(entry.cssBytes)}
                    </span>
                    {gzip === null ? null : (
                        <span className={tx.className(chip())}>
                            {formatBytes(gzip)} gzip
                        </span>
                    )}
                    <span className={tx.className(chip())}>
                        {entry.candidates.length} candidates
                    </span>
                    <span {...tx.props(bar.spacer)} />
                    {same === null ? null : same ? (
                        <span
                            className={tx.className(chip({ tone: 'ok' }))}
                            title="The CSS in the stylesheet module Vite serves equals the committed revision's CSS"
                        >
                            delivered = committed
                        </span>
                    ) : (
                        <span
                            className={tx.className(chip({ tone: 'warn' }))}
                            title="The CSS in the stylesheet module Vite serves differs from the committed revision's CSS"
                        >
                            delivered ≠ committed
                        </span>
                    )}
                </div>
                {css ? (
                    <CodeView
                        value={css.committed}
                        language="css"
                        dark={dark}
                        label="Committed CSS"
                    />
                ) : (
                    <div {...tx.props(layout.empty)}>Loading CSS…</div>
                )}
            </div>
        </div>
    )
}
