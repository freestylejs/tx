import { useState } from 'react'
import { tx } from '@tailwind-x/core'
import type { RevisionInfo, StageInfo } from '../../../shared/protocol.ts'
import { bar, chip, row, section, stageBar, text } from '../../design/styles.js'
import { diagnosticsOf, errorOf, type State } from '../../lib/store.js'
import { CandidateList } from './CandidateList.js'
import { layout } from './layout.js'

function statusTone(status: RevisionInfo['status']) {
    return status === 'committed' ? 'ok' : 'danger'
}

const notesOf = (stage: StageInfo): string =>
    Object.entries(stage.notes)
        .map(([name, value]) => `${name} ${value}`)
        .join(' · ')

/** Each mutation of the session: its stages with their time and notes, and what its commit changed. */
export function PipelineTab({ state }: { readonly state: State }) {
    const visible = state.revisions
    const [selected, setSelected] = useState<number | null>(null)
    const current =
        visible.find((revision) => revision.n === selected) ??
        visible[0] ??
        null
    return (
        <div {...tx.props(layout.split)} data-testid="pipeline">
            <div {...tx.props(layout.side)}>
                {state.pending ? (
                    <div className={tx.className(row({ state: 'active' }))}>
                        <span
                            className={tx.className(chip({ tone: 'accent' }))}
                        >
                            #{state.pending.n}
                        </span>
                        <span>
                            building ·{' '}
                            {state.pending.stages.at(-1)?.stage ?? 'queued'}
                        </span>
                    </div>
                ) : null}
                {visible.map((revision) => (
                    <button
                        key={revision.n}
                        type="button"
                        className={tx.className(
                            row({
                                state:
                                    current?.n === revision.n
                                        ? 'active'
                                        : 'idle',
                            })
                        )}
                        onClick={() => setSelected(revision.n)}
                    >
                        <span
                            className={tx.className(
                                chip({ tone: statusTone(revision.status) })
                            )}
                        >
                            #{revision.n}
                        </span>
                        <span {...tx.props(text.truncate)}>
                            {revision.phase === 'start'
                                ? 'initial build'
                                : revision.files.join(', ') || 'change'}
                        </span>
                        <span {...tx.props(bar.spacer)} />
                        <span {...tx.props(layout.num)}>
                            {Math.round(revision.wallMs)} ms
                        </span>
                    </button>
                ))}
                {visible.length === 0 && !state.pending ? (
                    <div {...tx.props(layout.empty)}>
                        Waiting for the first build.
                    </div>
                ) : null}
            </div>
            <div {...tx.props(layout.main)}>
                {current ? (
                    <RevisionDetail revision={current} state={state} />
                ) : (
                    <div {...tx.props(layout.empty)}>No revision yet.</div>
                )}
            </div>
        </div>
    )
}

function StageRows({
    stages,
    total,
}: {
    readonly stages: readonly StageInfo[]
    readonly total: number
}) {
    return (
        <div>
            {stages.map((stage, index) => (
                <div
                    key={`${stage.stage}-${index}`}
                    {...tx.props(layout.stageRow)}
                >
                    <span {...tx.props(text.monoBody)}>{stage.stage}</span>
                    <div {...tx.props(layout.track)}>
                        <div
                            {...tx.props(
                                layout.fill,
                                stage.ms < total * 0.02 && layout.fillQuiet,
                                stageBar.set(
                                    `${Math.min(100, Math.max(0.5, (stage.ms / total) * 100))}%`
                                )
                            )}
                        />
                    </div>
                    <span {...tx.props(layout.num)}>
                        {stage.ms.toFixed(1)} ms
                    </span>
                    <span {...tx.props(text.mono, text.tertiary)}>
                        {notesOf(stage)}
                    </span>
                </div>
            ))}
        </div>
    )
}

function RevisionDetail({
    revision,
    state,
}: {
    readonly revision: RevisionInfo
    readonly state: State
}) {
    const total = Math.max(
        1,
        revision.wallMs,
        ...revision.stages.map((stage) => stage.ms)
    )
    const project = state.projects[revision.n]
    const late = state.late[revision.n] ?? []
    return (
        <div {...tx.props(section.scroll)}>
            <div {...tx.props(layout.facts)}>
                <span
                    className={tx.className(
                        chip({ tone: statusTone(revision.status) })
                    )}
                >
                    {revision.status}
                </span>
                <span {...tx.props(text.strong)}>Revision #{revision.n}</span>
                <span {...tx.props(text.tertiary)}>
                    {revision.phase === 'start' ? 'session start' : 'apply'}
                </span>
                <span {...tx.props(bar.spacer)} />
                <span {...tx.props(layout.num)}>
                    {revision.wallMs.toFixed(1)} ms
                </span>
            </div>
            <div {...tx.props(layout.detail)}>
                <StageRows stages={revision.stages} total={total} />
                {late.length > 0 ? (
                    <>
                        <span {...tx.props(text.tertiary)}>
                            After the commit
                        </span>
                        <StageRows stages={late} total={total} />
                    </>
                ) : null}
                {project?.entries.map((entry) => (
                    <div key={entry.entryId} {...tx.props(layout.card)}>
                        <div {...tx.props(layout.list)}>
                            <span {...tx.props(text.strong)}>
                                Entry {entry.entryId}
                            </span>
                            <span className={tx.className(chip())}>
                                tailwindcss {entry.tailwind}
                            </span>
                            <span className={tx.className(chip())}>
                                {entry.candidates.length} candidates
                            </span>
                        </div>
                        {entry.delta ? (
                            <>
                                <CandidateList
                                    label="Added"
                                    values={entry.delta.additions}
                                    tone="ok"
                                />
                                <CandidateList
                                    label="Removed"
                                    values={entry.delta.removals}
                                    tone="danger"
                                />
                            </>
                        ) : null}
                    </div>
                ))}
                {revision.status === 'failed'
                    ? diagnosticsOf(revision).map((diagnostic, index) => (
                          <div
                              key={`${diagnostic.code}-${index}`}
                              {...tx.props(layout.diag)}
                          >
                              <span {...tx.props(text.mono)}>
                                  {diagnostic.code}
                              </span>
                              <span>{diagnostic.message}</span>
                          </div>
                      ))
                    : null}
                {errorOf(revision) === null ? null : (
                    <div {...tx.props(layout.diag)}>
                        <span>{errorOf(revision)}</span>
                    </div>
                )}
            </div>
        </div>
    )
}
