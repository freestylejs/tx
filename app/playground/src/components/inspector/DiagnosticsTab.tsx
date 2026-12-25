import { Fragment } from 'react'
import { tx } from '@tailwind-x/core'
import type { DiagnosticInfo } from '../../../shared/protocol.ts'
import { chip, section, text } from '../../design/styles.js'
import {
    diagnosticsOf,
    errorOf,
    latestRevision,
    type State,
} from '../../lib/store.js'
import type { InspectorProps } from '../Inspector.js'
import { layout } from './layout.js'

function Facts({ diagnostic }: { readonly diagnostic: DiagnosticInfo }) {
    const facts: [string, string][] = [
        ...(diagnostic.candidate ? [['Candidate', diagnostic.candidate]] : []),
        ...(diagnostic.key ? [['Key', diagnostic.key]] : []),
        ...(diagnostic.styleName ? [['Style', diagnostic.styleName]] : []),
        ...(diagnostic.propertyPath?.length
            ? [['Property', diagnostic.propertyPath.join('.')]]
            : []),
        ...(diagnostic.variantPath?.length
            ? [['Variant', diagnostic.variantPath.join(' › ')]]
            : []),
        ...(diagnostic.tokenPath?.length
            ? [['Token', diagnostic.tokenPath.join('.')]]
            : []),
    ] as [string, string][]
    return (
        <div {...tx.props(layout.kv)}>
            {facts.map(([name, value]) => (
                <Fragment key={name}>
                    <span>{name}</span>
                    <span {...tx.props(text.mono)}>{value}</span>
                </Fragment>
            ))}
        </div>
    )
}

function Located({
    diagnostic,
    failed,
    onReveal,
}: {
    readonly diagnostic: DiagnosticInfo
    readonly failed: boolean
    readonly onReveal: InspectorProps['onReveal']
}) {
    const { location } = diagnostic
    return (
        <div {...tx.props(failed ? layout.diag : layout.card)}>
            <div {...tx.props(layout.list)}>
                <span
                    className={tx.className(
                        chip({ tone: failed ? 'danger' : 'warn' })
                    )}
                >
                    {diagnostic.code}
                </span>
                {failed ? (
                    <span>
                        Build rejected. The previous revision stays committed
                        and served.
                    </span>
                ) : null}
            </div>
            <span {...tx.props(failed ? layout.diagMessage : text.body)}>
                {diagnostic.message}
            </span>
            {location ? (
                <button
                    type="button"
                    {...tx.props(layout.link, text.mono)}
                    onClick={() => onReveal(location.file, location.line)}
                >
                    {location.file}:{location.line}:{location.column}
                </button>
            ) : null}
            <Facts diagnostic={diagnostic} />
            {diagnostic.suggestedResolution ? (
                <div {...tx.props(layout.suggestion)}>
                    {diagnostic.suggestedResolution}
                </div>
            ) : null}
        </div>
    )
}

/** The last build's diagnostics at their source: a failure's, or the committed revision's own. */
export function DiagnosticsTab({
    state,
    onReveal,
}: {
    readonly state: State
    readonly onReveal: InspectorProps['onReveal']
}) {
    const latest = latestRevision(state.revisions)
    const diagnostics = diagnosticsOf(latest)
    const failed = latest?.status === 'failed'
    const error = errorOf(latest)
    if (error !== null)
        return (
            <div {...tx.props(section.scroll)} data-testid="diagnostics">
                <div {...tx.props(layout.detail)}>
                    <div {...tx.props(layout.diag)}>
                        <span>
                            Build rejected. The previous revision stays
                            committed and served.
                        </span>
                        <span {...tx.props(layout.diagMessage)}>{error}</span>
                    </div>
                </div>
            </div>
        )
    if (diagnostics.length === 0)
        return (
            <div {...tx.props(layout.empty)} data-testid="diagnostics">
                No diagnostics. The last build satisfied every contract.
            </div>
        )
    return (
        <div {...tx.props(section.scroll)} data-testid="diagnostics">
            <div {...tx.props(layout.detail)}>
                {diagnostics.map((diagnostic, index) => (
                    <Located
                        key={`${diagnostic.code}-${index}`}
                        diagnostic={diagnostic}
                        failed={failed}
                        onReveal={onReveal}
                    />
                ))}
            </div>
        </div>
    )
}
