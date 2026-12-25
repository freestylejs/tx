import { isCSSRequest, type Plugin } from 'vite'
import type { LibraryCssDecision } from '../library_css.ts'
import { isPlainCssRequest } from '../requests.ts'
import { stylesheetRequestFileOf } from './routing.ts'

/**
 * What TX serves from (session reference §14): the app's live session, or one
 * frozen `proposed` result in a Frame. Delivery reads only this, so both
 * sources answer CSS requests through the same plugin.
 */
export interface TxServing {
    /**
     * Settles once the serving answers requests (live: the first commit) for the hook's Vite environment; a live
     * serving refuses an environment Vite has closed.
     */
    ready(environment?: object): Promise<void>
    /** A lookup in the current serving's canonical route index; null before it opens. */
    entryOfCssFile(file: string): string | null
    /** An entry's CSS; throws an error presented for Vite when there is none to serve. */
    css(entryId: string): string
    /**
     * Any other CSS file: replaced when it is a linked library's precompiled CSS; throws an error
     * presented for Vite on TX1602. Absent (a Frame): every other file is kept.
     */
    libraryCss?(file: string): LibraryCssDecision
}

/** The config key that declares a Frame; a plain string survives Vite's config merge, and presence alone counts. */
export const FRAME_KEY = 'tailwindXFrame'

/** A live plugin's `apply`: absent under a config that declares a Frame, so its hooks never run there. */
export function withoutFrame(config: object): boolean {
    return (config as Record<string, unknown>)[FRAME_KEY] === undefined
}

/**
 * The delivery plugin: an entry's CSS request is answered from the serving, and
 * a linked library's precompiled CSS (`node_modules` included) by its authored
 * companion or nothing. Residual runtime imports resolve through the
 * app's own `@tailwind-x/runtime` (getting-started: the one dependency TX ships).
 */
export class DeliveryPlugin {
    readonly #name: string
    readonly #serving: TxServing
    readonly #apply: Plugin['apply']

    constructor(name: string, serving: TxServing, apply?: Plugin['apply']) {
        this.#name = name
        this.#serving = serving
        this.#apply = apply
    }

    plugin(): Plugin {
        const serving = this.#serving
        return {
            name: this.#name,
            enforce: 'pre',
            ...(this.#apply === undefined ? {} : { apply: this.#apply }),
            async load(id) {
                // The configured identity owns plain and direct requests, irrespective of the filename extension.
                const file = stylesheetRequestFileOf(id)
                if (file === null) return null
                // A possible stylesheet can start the session or acquire a route in a pending successor.
                // Other assets need neither a session nor its watch barrier.
                if (
                    serving.entryOfCssFile(file) === null &&
                    !isCSSRequest(file)
                )
                    return null
                await serving.ready(this.environment)
                const entry = serving.entryOfCssFile(file)
                if (entry !== null)
                    return { code: serving.css(entry), map: null }
                // Extension classification belongs only to the unrelated library stylesheet fallback.
                if (!isPlainCssRequest(file)) return null
                const library = serving.libraryCss?.(file)
                if (library === undefined || library.kind === 'keep')
                    return null
                if (library.companion !== null)
                    this.addWatchFile(library.companion)
                return { code: library.css, map: null }
            },
        }
    }
}
