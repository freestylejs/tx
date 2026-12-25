/// <reference types="vite/client" />

import { tx } from '@tailwind-x/core'

const liveReloadStyle = tx.style({
    display: 'flex', // @playground-hmr-display
    gap: 'gap-3',
    padding: 'p-4',
    borderRadius: 'rounded-lg',
    backgroundColor: 'bg-brand-subtle',
    color: 'text-foreground',
})

export const LIVE_RELOAD_EVENT = 'tx-playground:live-reload'
export const liveReloadClassName = tx.className(liveReloadStyle)
export const liveReloadMode = 'flex' // @playground-hmr-mode
export const liveReloadSignature = `layout:${liveReloadMode}`

export interface LiveReloadDetail {
    readonly className: string
    readonly mode: string
    readonly signature: string
}

if (import.meta.hot) {
    import.meta.hot.accept((next) => {
        if (!next) return
        const detail: LiveReloadDetail = {
            className: next.liveReloadClassName,
            mode: next.liveReloadMode,
            signature: next.liveReloadSignature,
        }
        if (
            typeof detail.className !== 'string' ||
            typeof detail.mode !== 'string' ||
            typeof detail.signature !== 'string'
        ) {
            throw new TypeError(
                'Tailwind-X Playground HMR module returned an invalid residual snapshot'
            )
        }
        window.dispatchEvent(
            new CustomEvent<LiveReloadDetail>(LIVE_RELOAD_EVENT, { detail })
        )
    })
}
