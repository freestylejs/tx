import { useState } from 'react'
import { tx } from '@tailwind-x/core'
import { EDITABLE_FILE } from '../../shared/protocol.ts'
import { templateById } from '../../shared/templates/index.ts'
import { control, row, section, text } from '../design/styles.js'
import type { State } from '../lib/store.js'

/** Project files before `src/` files. */
const rank = (file: string): number => (file.startsWith('src/') ? 1 : 0)

export function Files({
    state,
    onOpen,
    onCreate,
    onDelete,
    onShowTypes,
}: {
    readonly state: State
    readonly onOpen: (file: string) => void
    readonly onCreate: (file: string) => void
    readonly onDelete: (file: string) => void
    readonly onShowTypes: () => void
}) {
    const [draft, setDraft] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const files = Object.keys(state.files).sort(
        (left, right) => rank(left) - rank(right) || left.localeCompare(right)
    )
    const generated = Object.keys(state.types).sort()
    const template = templateById(state.templateId)

    const submit = () => {
        const name = (draft ?? '').trim().replace(/^\/+/u, '')
        const file = name.startsWith('src/') ? name : `src/${name}`
        if (!EDITABLE_FILE.test(file)) {
            setError('Use src/<name>.ts, .tsx or .css')
            return
        }
        if (file in state.files) {
            setError(`${file} already exists`)
            return
        }
        setDraft(null)
        setError(null)
        onCreate(file)
    }

    return (
        <nav {...tx.props(section.scroll)} aria-label="Project files">
            <div {...tx.props(section.heading)}>
                <span>Files</span>
                <button
                    type="button"
                    title="New file"
                    aria-label="New file"
                    className={tx.className(
                        control({ tone: 'ghost', shape: 'icon' })
                    )}
                    onClick={() => setDraft('')}
                >
                    +
                </button>
            </div>
            <div {...tx.props(section.list)}>
                {files.map((file) => (
                    <div key={file}>
                        <button
                            type="button"
                            className={tx.className(
                                row({
                                    state:
                                        state.open === file ? 'active' : 'idle',
                                })
                            )}
                            aria-current={
                                state.open === file ? 'page' : undefined
                            }
                            onClick={() => onOpen(file)}
                            onDoubleClick={() => {
                                if (
                                    !(file in template.files) &&
                                    file.startsWith('src/')
                                )
                                    onDelete(file)
                            }}
                            title={
                                file in template.files
                                    ? file
                                    : `${file} · double-click to delete`
                            }
                        >
                            <span {...tx.props(text.truncate)}>{file}</span>
                        </button>
                    </div>
                ))}
                {draft === null ? null : (
                    <form
                        onSubmit={(event) => {
                            event.preventDefault()
                            submit()
                        }}
                    >
                        <input
                            id="new-file"
                            // biome-ignore lint/a11y/noAutofocus: the field appears on request
                            autoFocus={true}
                            value={draft}
                            placeholder="src/card.ts"
                            onChange={(event) => setDraft(event.target.value)}
                            onBlur={() => {
                                if (!draft) setDraft(null)
                            }}
                            className={tx.className(row({ state: 'active' }))}
                        />
                        {error ? (
                            <div {...tx.props(section.heading, text.danger)}>
                                {error}
                            </div>
                        ) : null}
                    </form>
                )}
            </div>
            <div {...tx.props(section.heading)}>
                <span>Generated · .tx</span>
            </div>
            <div {...tx.props(section.list)}>
                {generated.length === 0 ? (
                    <span {...tx.props(section.heading, text.tertiary)}>
                        after the first build
                    </span>
                ) : (
                    generated.map((file) => (
                        <button
                            key={file}
                            type="button"
                            className={tx.className(
                                row({ origin: 'generated' })
                            )}
                            onClick={onShowTypes}
                            title={`${file} · generated by the engine, read-only`}
                        >
                            <span {...tx.props(text.truncate)}>{file}</span>
                        </button>
                    ))
                )}
            </div>
        </nav>
    )
}
