import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { TxProposal, TxProposalBatch } from '@tailwind-x/session'
import type { Plugin, Rollup } from 'vite'
import {
    FRAME_PLUGIN,
    type FrameApi,
    FrameServerPlugin,
    refused,
} from './frame_server.ts'
import { ErrorPresenter } from './presentation.ts'
import {
    assetSpellingOf,
    CssRoutes,
    hasQuery,
    requestFileOf,
    sourceFileOf,
} from './routing.ts'
import { DeliveryPlugin, FRAME_KEY, type TxServing } from './serving.ts'

type Proposed = Extract<TxProposal, { readonly kind: 'proposed' }>

/** A settled proposal and the batch that was proposed. */
export interface TailwindXFrameInput {
    readonly proposal: Proposed
    /** The batch given to `propose()`, its files named by absolute path. */
    readonly batch: TxProposalBatch
}

/**
 * A preview host for one settled proposal (session reference §14, Frame). Spread
 * the fragment into the inline config of a separate `createServer`: the app's
 * live plugins are absent under its key, and the Frame serves the proposal's
 * CSS and transforms, with the batch's bytes for every file in the batch. It
 * holds no session, runs no watch or HMR, writes nothing, and is replaced, not
 * updated, for a new proposal.
 */
export function tailwindXFrame(input: TailwindXFrameInput): {
    readonly tailwindXFrame: { readonly protocol: 1 }
    readonly plugins: Plugin[]
} {
    return {
        [FRAME_KEY]: Object.freeze({ protocol: 1 as const }),
        plugins: new Frame(input).plugins(),
    }
}

/** A Frame's serving: the proposal's routes and CSS, and the batch's bytes. */
class Frame implements TxServing {
    readonly #proposal: Proposed
    readonly #routes: CssRoutes
    /** The batch's bytes by absolute file. */
    readonly #batch: ReadonlyMap<string, string>
    readonly #api: FrameApi = { tailwindXFrame: Object.freeze({}) }
    #root: string | null = null
    readonly #presenter: ErrorPresenter

    constructor(input: TailwindXFrameInput) {
        this.#proposal = proposedOf(input)
        this.#routes = new CssRoutes(this.#proposal.routes)
        this.#batch = batchOf(input)
        // Errors are framed from the batch's bytes for a file in the batch, never from the disk.
        this.#presenter = new ErrorPresenter(
            () => this.#root ?? process.cwd(),
            (file) => this.#batch.get(file)
        )
    }

    plugins(): Plugin[] {
        const server = new FrameServerPlugin(this.#api, (root) => {
            this.#root = root
        })
        return [
            server.plugin(),
            this.#source(),
            {
                ...new DeliveryPlugin(`${FRAME_PLUGIN}css`, this).plugin(),
                api: this.#api,
            },
        ]
    }

    async ready(): Promise<void> {}

    entryOfCssFile(file: string): string | null {
        return this.#routes.entryOf(file)
    }

    css(entryId: string): string {
        try {
            return this.#proposal.css(entryId)
        } catch (error) {
            throw this.#presenter.present(error)
        }
    }

    /**
     * `tailwind-x:frame:source`: a source request is transformed at `load`
     * (`order: 'pre'`), before any plugin's transform, so the app's plugin
     * order cannot change what the Frame serves.
     */
    #source(): Plugin {
        return {
            name: `${FRAME_PLUGIN}source`,
            enforce: 'pre',
            api: this.#api,
            load: {
                order: 'pre',
                handler: (id) => this.#load(id),
            },
        }
    }

    async #load(id: string): Promise<Rollup.LoadResult> {
        const file = requestFileOf(id)
        if (file === null) return null
        const held = this.#batch.get(file)
        const spelling = assetSpellingOf(id)
        if (spelling !== null) {
            if (held !== undefined)
                throw this.#presenter.present(
                    refused(
                        `A Frame serves ${file} only as the proposal's module, but ${id} asks for its ?${spelling} spelling.`
                    )
                )
            if (spelling === 'url' && this.entryOfCssFile(file))
                throw this.#presenter.present(
                    refused(
                        `A Frame serves ${file} only as the proposal's CSS, but ${id} asks for a URL of the CSS entry.`
                    )
                )
            return null
        }
        // Any other query (a framework block, a worker wrapper) is Vite's; an entry's CSS is delivery's.
        if (hasQuery(id) || this.entryOfCssFile(file) !== null) return null
        if (sourceFileOf(id) === null) return held ?? null
        const source = held ?? (await readFile(file, 'utf8').catch(() => null))
        if (source === null) return null
        let result: ReturnType<Proposed['transform']>
        try {
            // A file outside the batch whose disk bytes moved after the run throws TX0001: the Frame is outdated.
            result = this.#proposal.transform({ file, source, sourceMap: true })
        } catch (error) {
            throw this.#presenter.present(error)
        }
        if (result !== null) return { code: result.code, map: result.map }
        // A batch file TX does not transform is served its batch bytes.
        return held ?? null
    }
}

function proposedOf(input: TailwindXFrameInput): Proposed {
    const proposal = (input as Partial<TailwindXFrameInput> | undefined)
        ?.proposal as Partial<TxProposal> | undefined
    if (proposal?.kind !== 'proposed')
        throw refused(
            `tailwindXFrame() serves a proposed result, not ${proposal?.kind ?? String(proposal)}.`
        )
    return proposal as Proposed
}

function batchOf(input: TailwindXFrameInput): Map<string, string> {
    const changes = (input.batch as Partial<TxProposalBatch> | undefined)
        ?.changes as readonly unknown[] | undefined
    if (!Array.isArray(changes))
        throw refused('tailwindXFrame() needs the batch given to propose().')
    const batch = new Map<string, string>()
    for (const change of changes as readonly Partial<
        TxProposalBatch['changes'][number]
    >[]) {
        if (
            change?.kind !== 'update' ||
            typeof change.file !== 'string' ||
            typeof change.source !== 'string'
        )
            throw refused(
                'tailwindXFrame() needs the batch given to propose(): updates with a file and its source.'
            )
        if (!path.isAbsolute(change.file))
            throw refused(
                `A Frame's batch names its files by absolute path, not ${change.file}.`
            )
        batch.set(path.resolve(change.file), change.source)
    }
    return batch
}
