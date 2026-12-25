import {
    type CatalogueSummary,
    defineRecord,
    type FactAnswer,
    field,
    hashObject,
} from '@tailwind-x/model'
import {
    type CatalogueTypes,
    probeAnswers,
    type ThemeTypesInput,
    Typegen,
    TYPEGEN_FORMAT,
    type TypegenOptions,
} from '@tailwind-x/typegen'
import type { KnowledgeStore } from '../store/knowledge_store.ts'

/** A rendered catalogue layer in the knowledge store (architecture §7): its files, keyed by what they are a function of. */
export const TypesCatalogueRecord = defineRecord('types-catalogue', {
    id: field.string(),
    digest: field.string(),
    files: field.array(
        field.object({ path: field.string(), content: field.string() })
    ),
    /** The style keys each entry's schema declares (`EntryProperties`). */
    properties: field.object({
        imports: field.array(
            field.object({ name: field.string(), file: field.string() })
        ),
        members: field.string(),
    }),
})

/** The typegen options of a layer: every one given, except `variables`, which only `forbid` sets (`false`). */
type CacheOptions = Required<Omit<TypegenOptions, 'variables'>> &
    Pick<TypegenOptions, 'variables'>

/**
 * What the host answered for probe candidates, and whether the state had read, by then, only what the summary covers
 * (`CatalogueSummary.reads`): a catalogue rendered from answers that are not `settled` (a plugin read a file or variable for
 * a class) is a function of more than its id, and is kept nowhere.
 */
export interface ProbeAnswers {
    readonly answers: Readonly<Record<string, FactAnswer>>
    readonly settled: boolean
}

/** Answers probe candidates under the state the catalogue is rendered for: the host's `facts`. */
export type ProbeAsker = (probes: readonly string[]) => Promise<ProbeAnswers>

const NONE: ProbeAnswers = { answers: {}, settled: true }

/** Where a catalogue layer came from, for the stage notes: `ahead`, rendered or read earlier in the run (`ahead()`). */
export type CatalogueSource = 'memory' | 'store' | 'rendered' | 'ahead'

/**
 * What `ahead()` did, for the stage notes: `kept`, the layer (or its failure) was already kept; `unsettled`, a layer
 * rendered and not kept (its own turn renders it again); `skipped`, nothing, because an earlier `ahead()` failed.
 */
export type AheadSource =
    | 'memory'
    | 'store'
    | 'rendered'
    | 'kept'
    | 'unsettled'
    | 'skipped'

/** What `ahead()` kept for a later `catalogue()` of the same id: the layer read or rendered, or the read's or render's failure. */
type AheadLayer =
    | { readonly catalogue: CatalogueTypes; readonly stored: boolean }
    | { readonly failure: unknown }

/**
 * The catalogue layer of each state (architecture §5 typegen): memoized in memory per
 * catalogue id (the knowledge digest, the entry's theme input, the typegen
 * format and options), and kept in the knowledge store under the catalogue id
 * and the typegen options (the store adds TX's code version). Two projections
 * can share a knowledge digest and differ in their token paths, so the id, not
 * the digest, keys a catalogue. The probe set is a function of the id's
 * inputs and TX's code, so it is planned only to render: a hit plans nothing
 * and asks the host nothing. A rendered layer's own directory is named by the
 * id and its answers as well.
 */
export class CatalogueCache {
    readonly #typegen: Typegen
    readonly #options: CacheOptions
    readonly #store: KnowledgeStore
    readonly #memo = new Map<string, CatalogueTypes>()
    /**
     * Layers `ahead()` read or rendered for a later `catalogue()` of the same id: what that call takes at its own turn,
     * where it would have read or rendered them, or raises there when the read or render failed. Only a settled layer
     * is kept, a pure function of its id as the store's and the memo's are; `forgetAhead()` drops what no call took.
     */
    readonly #ahead = new Map<string, AheadLayer>()
    /** An `ahead()` failed: the run fails at that layer's turn or before, so no later `ahead()` asks the host again. */
    #aheadFailed = false

    constructor(options: CacheOptions, store: KnowledgeStore) {
        this.#typegen = new Typegen(options)
        this.#options = options
        this.#store = store
    }

    get typegen(): Typegen {
        return this.#typegen
    }

    /** The catalogue layer of `summary` with the entry's theme input; `ask` answers probes under that state. */
    async catalogue(
        summary: CatalogueSummary,
        theme: ThemeTypesInput,
        ask: ProbeAsker
    ): Promise<{ catalogue: CatalogueTypes; source: CatalogueSource }> {
        const id = this.#typegen.catalogueId(summary, theme)
        const memo = this.#memo.get(id)
        if (memo) return { catalogue: memo, source: 'memory' }
        // Read or rendered ahead: taken here, and stored and memoized here, as the read or render it stands for; its
        // failure is raised here, where that read or render would have failed.
        const ahead = this.#ahead.get(id)
        if (ahead !== undefined) {
            this.#ahead.delete(id)
            if ('failure' in ahead) throw ahead.failure
            if (!ahead.stored)
                await this.#store.write(
                    TypesCatalogueRecord,
                    this.#keyOf(id),
                    ahead.catalogue
                )
            this.#memo.set(id, ahead.catalogue)
            return { catalogue: ahead.catalogue, source: 'ahead' }
        }
        const stored = await this.#stored(id, summary)
        if (stored !== undefined) {
            this.#memo.set(id, stored)
            return { catalogue: stored, source: 'store' }
        }
        const { catalogue, settled } = await this.#render(summary, theme, ask)
        if (!settled) return { catalogue, source: 'rendered' }
        await this.#store.write(
            TypesCatalogueRecord,
            this.#keyOf(id),
            catalogue
        )
        this.#memo.set(id, catalogue)
        return { catalogue, source: 'rendered' }
    }

    /**
     * Reads or renders now the layer that a later `catalogue()` of the same summary and theme input takes at its own
     * turn (`ask` answers the probes under that state, which the host holds now), so that call asks the host nothing.
     * It stores and memoizes nothing: the later call does, as it would have. An unsettled layer is not kept. A failure
     * is kept and rethrown: the later call raises it, and no later `ahead()` reads or renders anything.
     */
    async ahead(
        summary: CatalogueSummary,
        theme: ThemeTypesInput,
        ask: ProbeAsker
    ): Promise<AheadSource> {
        const id = this.#typegen.catalogueId(summary, theme)
        if (this.#memo.has(id)) return 'memory'
        if (this.#ahead.has(id)) return 'kept'
        if (this.#aheadFailed) return 'skipped'
        try {
            const stored = await this.#stored(id, summary)
            if (stored !== undefined) {
                this.#ahead.set(id, { catalogue: stored, stored: true })
                return 'store'
            }
            const { catalogue, settled } = await this.#render(
                summary,
                theme,
                ask
            )
            if (!settled) return 'unsettled'
            this.#ahead.set(id, { catalogue, stored: false })
            return 'rendered'
        } catch (error) {
            this.#aheadFailed = true
            this.#ahead.set(id, { failure: error })
            throw error
        }
    }

    /** Drops what `ahead()` kept that no `catalogue()` took, failures included. */
    forgetAhead(): void {
        this.#ahead.clear()
        this.#aheadFailed = false
    }

    #keyOf(id: string) {
        return {
            catalogue: id,
            typegen: { format: TYPEGEN_FORMAT, ...this.#options },
        }
    }

    async #stored(
        id: string,
        summary: CatalogueSummary
    ): Promise<CatalogueTypes | undefined> {
        const stored = await this.#store.read(
            TypesCatalogueRecord,
            this.#keyOf(id)
        )
        return stored !== undefined && stored.digest === summary.digest
            ? stored
            : undefined
    }

    /** Plans the layer's probes, has `ask` answer them, and renders it. */
    async #render(
        summary: CatalogueSummary,
        theme: ThemeTypesInput,
        ask: ProbeAsker
    ): Promise<{ catalogue: CatalogueTypes; settled: boolean }> {
        const probes = this.#typegen.plan(summary, theme)
        const { answers, settled } =
            probes.length > 0 ? await ask(probes) : NONE
        // The layer is named by its answers too, settled or not: the same answers are one layer, whether the plugin
        // read its file in this process or a process before (a kept entry's types after a respawn).
        const catalogue = this.#typegen.catalogue(
            summary,
            probeAnswers(answers),
            theme,
            hashObject(answers)
        )
        return { catalogue, settled }
    }
}
