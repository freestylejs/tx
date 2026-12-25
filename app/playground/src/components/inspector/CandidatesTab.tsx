import { useState } from 'react'
import { tx } from '@tailwind-x/core'
import { bar, chip, section, text } from '../../design/styles.js'
import type { State } from '../../lib/store.js'
import { CandidateList } from './CandidateList.js'
import { layout } from './layout.js'

/** The entry's candidates, and what the last commit added and removed against the commit before it. */
export function CandidatesTab({ state }: { readonly state: State }) {
    const [query, setQuery] = useState('')
    const entries = state.project?.entries ?? []
    const added = new Set(
        entries.flatMap((entry) => entry.delta?.additions ?? [])
    )
    const rows = entries.flatMap((entry) =>
        entry.candidates.map((candidate) => ({
            entryId: entry.entryId,
            candidate,
        }))
    )
    const filtered = rows.filter((item) =>
        item.candidate.includes(query.trim())
    )
    return (
        <div {...tx.props(layout.main)} data-testid="candidates">
            <div {...tx.props(layout.facts)}>
                <span {...tx.props(text.strong)}>{rows.length} candidates</span>
                <span {...tx.props(text.tertiary)}>
                    Every class the entry's CSS was built for in the committed
                    revision.
                </span>
                <span {...tx.props(bar.spacer)} />
                <input
                    id="candidate-filter"
                    type="search"
                    placeholder="Filter"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    {...tx.props(layout.search)}
                />
            </div>
            <div {...tx.props(section.scroll)}>
                {entries.map((entry) =>
                    entry.delta &&
                    (entry.delta.additions.length > 0 ||
                        entry.delta.removals.length > 0) ? (
                        <div
                            key={entry.entryId}
                            {...tx.props(layout.card, layout.detail)}
                        >
                            <CandidateList
                                label="Added by the last commit"
                                values={entry.delta.additions}
                                tone="ok"
                            />
                            <CandidateList
                                label="Removed by the last commit"
                                values={entry.delta.removals}
                                tone="danger"
                            />
                        </div>
                    ) : null
                )}
                <table {...tx.props(layout.table)}>
                    <thead>
                        <tr>
                            <th {...tx.props(layout.th)}>Candidate</th>
                            <th {...tx.props(layout.th)}>Entry</th>
                            <th {...tx.props(layout.th)}>Last commit</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filtered.map((item) => (
                            <tr key={`${item.entryId}:${item.candidate}`}>
                                <td {...tx.props(layout.td, text.mono)}>
                                    {item.candidate}
                                </td>
                                <td {...tx.props(layout.td)}>{item.entryId}</td>
                                <td {...tx.props(layout.td)}>
                                    {added.has(item.candidate) ? (
                                        <span
                                            className={tx.className(
                                                chip({ tone: 'ok' })
                                            )}
                                        >
                                            added
                                        </span>
                                    ) : null}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    )
}
