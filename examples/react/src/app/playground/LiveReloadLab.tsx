import { useEffect, useState } from 'react'
import {
    LIVE_RELOAD_EVENT,
    type LiveReloadDetail,
    liveReloadClassName,
    liveReloadMode,
    liveReloadSignature,
} from './live-reload.style.js'

interface LiveReloadSnapshot extends LiveReloadDetail {
    readonly updateCount: number
}

const initialSnapshot: LiveReloadSnapshot = {
    className: liveReloadClassName,
    mode: liveReloadMode,
    signature: liveReloadSignature,
    updateCount: 0,
}

function isLiveReloadDetail(value: unknown): value is LiveReloadDetail {
    if (typeof value !== 'object' || value === null) return false
    const detail = value as Partial<LiveReloadDetail>
    return (
        typeof detail.className === 'string' &&
        typeof detail.mode === 'string' &&
        typeof detail.signature === 'string'
    )
}

export function LiveReloadLab() {
    const [snapshot, setSnapshot] = useState(initialSnapshot)

    useEffect(() => {
        const onLiveReload = (event: Event) => {
            if (
                !(event instanceof CustomEvent) ||
                !isLiveReloadDetail(event.detail)
            ) {
                return
            }
            setSnapshot((current) => ({
                ...event.detail,
                updateCount: current.updateCount + 1,
            }))
        }
        window.addEventListener(LIVE_RELOAD_EVENT, onLiveReload)
        return () => window.removeEventListener(LIVE_RELOAD_EVENT, onLiveReload)
    }, [])

    return (
        <section className="mt-6 rounded-panel border border-border bg-surface p-6 shadow-panel">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
                <div>
                    <p className="font-semibold text-foreground">
                        Source-to-browser Live Reload
                    </p>
                    <p className="mt-1 max-w-2xl text-muted text-sm leading-relaxed">
                        Edit the marked display value in{' '}
                        <code className="rounded bg-brand-subtle px-1.5 py-0.5 text-accent">
                            src/app/playground/live-reload.style.ts
                        </code>
                        . The Build Session commits new CSS and Vite applies it
                        without remounting this React tree.
                    </p>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full border border-border px-3 py-1.5">
                        mode: <strong>{snapshot.mode}</strong>
                    </span>
                    <span className="rounded-full border border-border px-3 py-1.5">
                        accepted updates:{' '}
                        <strong>{snapshot.updateCount}</strong>
                    </span>
                </div>
            </div>

            <div
                data-testid="live-reload-probe"
                data-live-mode={snapshot.mode}
                data-live-signature={snapshot.signature}
                data-live-update-count={snapshot.updateCount}
                className={snapshot.className}
            >
                {['Build Session', 'Committed CSS', 'Vite HMR'].map(
                    (label, index) => (
                        <div
                            key={label}
                            className="min-w-0 flex-1 rounded-md border border-border bg-surface p-4"
                        >
                            <span className="text-muted text-xs">
                                0{index + 1}
                            </span>
                            <p className="mt-1 font-semibold text-sm">
                                {label}
                            </p>
                        </div>
                    )
                )}
            </div>
        </section>
    )
}
