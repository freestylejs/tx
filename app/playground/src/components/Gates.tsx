import { useState } from 'react'
import { tx } from '@tailwind-x/core'
import type { FileMap } from '../../shared/protocol.ts'
import { templateById } from '../../shared/templates/index.ts'
import { control, text } from '../design/styles.js'
import { notice } from '../design/notice.js'
import { theme } from '../design/theme.js'
import { acceptToken } from '../lib/connection.js'

/** Asks for the launch link when the browser holds no token. */
export function TokenGate({
    onToken,
}: {
    readonly onToken: (token: string) => void
}) {
    const [link, setLink] = useState('')
    const [error, setError] = useState<string | null>(null)
    return (
        <main {...theme.attrs('system')} {...tx.props(notice.gate)}>
            <form
                {...tx.props(notice.card)}
                onSubmit={(event) => {
                    event.preventDefault()
                    const token = acceptToken(link)
                    if (token) onToken(token)
                    else
                        setError(
                            'That link has no token. Copy the whole line the command printed.'
                        )
                }}
            >
                <strong {...tx.props(text.title)}>
                    Connect to your playground server
                </strong>
                <span {...tx.props(text.body)}>
                    Run <code {...tx.props(notice.code)}>pnpm playground</code>{' '}
                    in the tailwind-x repository and paste the link it prints. A
                    shared project in this address loads once you are connected.
                </span>
                <input
                    id="launch-link"
                    value={link}
                    placeholder="http://127.0.0.1:5188/?token=…"
                    onChange={(event) => setLink(event.target.value)}
                    {...tx.props(notice.input)}
                />
                {error ? <span {...tx.props(text.danger)}>{error}</span> : null}
                <button
                    type="submit"
                    className={tx.className(control({ tone: 'primary' }))}
                >
                    Connect
                </button>
            </form>
        </main>
    )
}

/** A shared project that differs from its template, waiting for the developer's consent. */
export interface PendingShare {
    readonly template: string
    readonly tailwind: string
    readonly files: FileMap
    readonly open: string
    readonly changed: readonly string[]
    readonly defaultTailwind: string
}

/**
 * A link's own files run on this machine (config, plugins, the dev server's
 * modules), so they wait for the developer's consent; the launch token is not
 * consent.
 */
export function ShareGate({
    share,
    onRun,
    onDecline,
}: {
    readonly share: PendingShare
    readonly onRun: () => void
    readonly onDecline: () => void
}) {
    return (
        <main {...theme.attrs('system')} {...tx.props(notice.gate)}>
            <section
                data-testid="share-gate"
                aria-label="Shared project"
                {...tx.props(notice.card)}
            >
                <strong {...tx.props(text.title)}>
                    Run this shared project on your machine?
                </strong>
                <span {...tx.props(text.body)}>
                    This link changes the {templateById(share.template).title}{' '}
                    template. Opening it builds the project in a dev server on
                    this machine, which runs its config, Tailwind plugins and
                    modules with your permissions. Run it only if you trust
                    whoever sent the link.
                </span>
                <span {...tx.props(text.body)}>
                    Changed files:{' '}
                    {share.changed.map((file, index) => (
                        <span key={file}>
                            {index > 0 ? ', ' : null}
                            <code {...tx.props(notice.code)}>{file}</code>
                        </span>
                    ))}
                </span>
                <button
                    type="button"
                    className={tx.className(control({ tone: 'primary' }))}
                    onClick={onRun}
                >
                    Run shared project
                </button>
                <button
                    type="button"
                    className={tx.className(control())}
                    onClick={onDecline}
                >
                    Open the template instead
                </button>
            </section>
        </main>
    )
}
