import { useState } from 'react'
import { tx } from '@tailwind-x/core'
import { bar, row, section, text } from '../../design/styles.js'
import { formatBytes } from '../../lib/css_layers.js'
import type { State } from '../../lib/store.js'
import { CodeView } from '../CodeView.js'
import { layout } from './layout.js'

/** The `.tx/` tree the engine wrote for the committed revision. */
export function TypesTab({
    state,
    dark,
}: {
    readonly state: State
    readonly dark: boolean
}) {
    const files = Object.keys(state.types).sort()
    const [file, setFile] = useState<string | null>(null)
    const current =
        file && files.includes(file)
            ? file
            : (files.find((candidate) => candidate.endsWith('env.d.ts')) ??
              files[0])
    return (
        <div {...tx.props(layout.split)} data-testid="types">
            <div {...tx.props(layout.side)}>
                <div {...tx.props(section.heading)}>
                    <span>Generated declarations</span>
                </div>
                {Object.entries(state.types)
                    .sort(([left], [right]) => left.localeCompare(right))
                    .map(([candidate, content]) => (
                        <button
                            key={candidate}
                            type="button"
                            className={tx.className(
                                row({
                                    state:
                                        candidate === current
                                            ? 'active'
                                            : 'idle',
                                    origin: 'generated',
                                })
                            )}
                            onClick={() => setFile(candidate)}
                        >
                            <span {...tx.props(text.truncate)}>
                                {candidate}
                            </span>
                            <span {...tx.props(bar.spacer)} />
                            <span {...tx.props(layout.num)}>
                                {formatBytes(
                                    new TextEncoder().encode(content).byteLength
                                )}
                            </span>
                        </button>
                    ))}
            </div>
            <div {...tx.props(layout.main)}>
                {current !== undefined && state.types[current] !== undefined ? (
                    <CodeView
                        value={state.types[current]}
                        language="typescript"
                        dark={dark}
                        label="Generated declarations"
                    />
                ) : (
                    <div {...tx.props(layout.empty)}>
                        Declarations appear after the first committed build.
                    </div>
                )}
            </div>
        </div>
    )
}
