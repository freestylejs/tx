import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { isCSSRequest } from 'vite'
import {
    hasQuery,
    isPlainCssRequest,
    requestFileOf,
    sourceFileOf,
} from '../requests.ts'

/**
 * Request routing for every Vite serving (session reference §14): which requests
 * carry a module's own bytes (`sourceFileOf`), which name an entry's CSS, and
 * which ask for another spelling of a file. One implementation: the live
 * serving and a Frame route the same request ids the same way.
 */

/** What routing reads of a `TxCssRoute`: the entry, and the CSS entry file its requests name. */
export interface ServedRoute {
    readonly entryId: string
    readonly cssEntry: string
}

/** The Vite spellings whose bytes are not the module a file compiles to. */
export type AssetSpelling = 'raw' | 'url' | 'inline'

const ASSET_SPELLINGS: readonly AssetSpelling[] = ['raw', 'url', 'inline']

export { hasQuery, requestFileOf, sourceFileOf }

/** Vite's spelling of a stylesheet a page links (`<link rel="stylesheet">`): served as CSS text, not as a module. */
const DIRECT = '?direct'

/**
 * The CSS file whose own CSS a request asks for, or `null`: a plain CSS request, or Vite's `?direct` spelling of one
 * (a page's `<link>` to it in dev), which gets the same CSS. Any other query-bearing request is Vite's.
 */
export function stylesheetRequestFileOf(id: string): string | null {
    const file = id.endsWith(DIRECT) ? id.slice(0, -DIRECT.length) : id
    return hasQuery(file) ? null : requestFileOf(file)
}

/** A non-entry stylesheet eligible for linked-library CSS replacement. */
export function cssFileOf(id: string): string | null {
    const file = stylesheetRequestFileOf(id)
    return file !== null && isPlainCssRequest(file) ? file : null
}

/** Configured entry identity, indexed once for the lifetime of a session or Frame. */
export class CssRoutes {
    readonly #entries = new Map<string, string>()

    constructor(routes: readonly ServedRoute[], configFile?: string) {
        for (const route of routes) {
            const file = route.cssEntry
            // Vite's CSS Modules filename convention scopes class names or removes unused exports.
            const moduleName = path
                .basename(file, path.extname(file))
                .endsWith('.module')
            if (hasQuery(file) || !isCSSRequest(file) || moduleName)
                throw new TxError(
                    'TX0001',
                    `Vite cannot serve configured CSS entry ${file} as global CSS`,
                    {
                        entryId: route.entryId,
                        location: {
                            file: configFile ?? file,
                            line: 1,
                            column: 1,
                        },
                        suggestedResolution:
                            'Use a non-module stylesheet filename supported by Vite, such as .css or .pcss.',
                    }
                )
            const canonical = path.resolve(file)
            if (!this.#entries.has(canonical))
                this.#entries.set(canonical, route.entryId)
        }
    }

    /** The entry whose canonical CSS file this request names. */
    entryOf(file: string): string | null {
        return this.#entries.get(file) ?? null
    }

    requestEntry(id: string): string | null {
        const file = stylesheetRequestFileOf(id)
        return file === null ? null : this.entryOf(file)
    }
}

/** The asset spelling a request asks for (`?raw`, `?url`, `?inline`), or `null`. */
export function assetSpellingOf(id: string): AssetSpelling | null {
    if (id.startsWith('\0')) return null
    const query = id.indexOf('?')
    if (query === -1) return null
    const params = new URLSearchParams(id.slice(query + 1).split('#')[0])
    return ASSET_SPELLINGS.find((spelling) => params.has(spelling)) ?? null
}
