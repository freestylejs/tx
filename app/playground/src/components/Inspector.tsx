import { tx } from '@tailwind-x/core'
import type { ClientMessage } from '../../shared/protocol.ts'
import { chip, tab } from '../design/styles.js'
import {
    diagnosticsOf,
    type InspectorTab,
    latestRevision,
    type State,
} from '../lib/store.js'
import { CandidatesTab } from './inspector/CandidatesTab.js'
import { CssTab } from './inspector/CssTab.js'
import { DiagnosticsTab } from './inspector/DiagnosticsTab.js'
import { JsTab } from './inspector/JsTab.js'
import { layout } from './inspector/layout.js'
import { PipelineTab } from './inspector/PipelineTab.js'
import { TypesTab } from './inspector/TypesTab.js'

const TABS: readonly { readonly id: InspectorTab; readonly label: string }[] = [
    { id: 'pipeline', label: 'Pipeline' },
    { id: 'css', label: 'CSS' },
    { id: 'js', label: 'JS' },
    { id: 'types', label: 'Types' },
    { id: 'candidates', label: 'Candidates' },
    { id: 'diagnostics', label: 'Diagnostics' },
]

export interface InspectorProps {
    readonly state: State
    readonly dark: boolean
    readonly send: (message: ClientMessage) => void
    readonly onTab: (tab: InspectorTab) => void
    readonly onReveal: (file: string, line: number) => void
}

/** What the engine did: the pipeline, the CSS, the residual JavaScript, the types, the candidates and the diagnostics. */
export function Inspector({
    state,
    dark,
    send,
    onTab,
    onReveal,
}: InspectorProps) {
    const diagnostics = diagnosticsOf(latestRevision(state.revisions))
    const counts: Partial<Record<InspectorTab, string>> = {}
    if (state.project)
        counts.candidates = String(
            state.project.entries.reduce(
                (sum, entry) => sum + entry.candidates.length,
                0
            )
        )
    if (diagnostics.length > 0) counts.diagnostics = String(diagnostics.length)
    return (
        <>
            <div
                {...tx.props(layout.tabs)}
                role="tablist"
                aria-label="Inspector"
            >
                {TABS.map((item) => (
                    <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={state.tab === item.id}
                        className={tx.className(
                            tab({
                                state:
                                    state.tab === item.id ? 'active' : 'idle',
                            })
                        )}
                        onClick={() => onTab(item.id)}
                    >
                        {item.label}
                        {counts[item.id] ? (
                            <span
                                className={tx.className(
                                    chip({
                                        tone:
                                            item.id === 'diagnostics'
                                                ? 'danger'
                                                : 'neutral',
                                    })
                                )}
                            >
                                {counts[item.id]}
                            </span>
                        ) : null}
                    </button>
                ))}
            </div>
            {state.tab === 'pipeline' ? <PipelineTab state={state} /> : null}
            {state.tab === 'css' ? (
                <CssTab state={state} dark={dark} send={send} />
            ) : null}
            {state.tab === 'js' ? (
                <JsTab state={state} dark={dark} send={send} />
            ) : null}
            {state.tab === 'types' ? (
                <TypesTab state={state} dark={dark} />
            ) : null}
            {state.tab === 'candidates' ? (
                <CandidatesTab state={state} />
            ) : null}
            {state.tab === 'diagnostics' ? (
                <DiagnosticsTab state={state} onReveal={onReveal} />
            ) : null}
        </>
    )
}
