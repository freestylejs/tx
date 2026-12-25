import type { CatalogueSummary } from '@tailwind-x/model'
import {
    holdsReads,
    sameState,
    TxError,
    userStateReads,
} from '@tailwind-x/model'
import type { PackageTokenTypes, ThemeTypesInput } from '@tailwind-x/typegen'
import type { ProbeAnswers } from '../types/catalogue_cache.ts'
import type {
    RenderedEntryTypes,
    TypesResult,
    TypesStage,
} from '../types/types_stage.ts'
import type { EntryPipeline, EntrySpec } from './entry_pipeline.ts'
import { isNotLoaded } from './host_errors.ts'
import type { StageClock } from './stage_clock.ts'
import {
    neverSuperseded,
    type Superseded,
    SupersededWork,
    stopIfSuperseded,
} from './superseded.ts'

/** What an entry's types are rendered from: its knowledge summary, its theme input and its linked packages' token names. */
export interface TypesInput {
    readonly summary: CatalogueSummary
    readonly theme: ThemeTypesInput
    readonly packageTokens: readonly PackageTokenTypes[]
}

/**
 * One render of the `.tx/` types (architecture §5, §8): each entry's catalogue layer (from memory, the store, or rendered
 * with probes answered under the entry's state, which is loaded again when the host holds another), then one commit of
 * every entry layer. A layer read or rendered `ahead` (a one-shot build's, right after its entry ran; the held entry's,
 * first) is taken at its entry's own turn. A proposal takes the layers alone. A dev host's render after a commit stops
 * at its next step once an `apply` waits behind it (`superseded`): it neither reloads the next state nor writes
 * anything.
 */
export class TypesRun {
    readonly #types: TypesStage
    readonly #pipeline: EntryPipeline

    constructor(types: TypesStage, pipeline: EntryPipeline) {
        this.#types = types
        this.#pipeline = pipeline
    }

    async render(
        specs: readonly EntrySpec[],
        inputOf: (spec: EntrySpec) => Promise<TypesInput>,
        clock: StageClock,
        superseded: Superseded = neverSuperseded
    ): Promise<TypesResult> {
        const rendered = await this.layers(specs, inputOf, clock, superseded)
        stopIfSuperseded(superseded)
        return clock.stage('types: commit', () => this.#types.commit(rendered))
    }

    /**
     * Each entry's catalogue layer, committed nowhere (a proposal's types), in spec order. The layer of the entry whose
     * state the host holds, when that entry is not the first, is read or rendered first (`ahead`), so no state is
     * loaded again for it; it is taken, stored and memoized at its own turn, and every failure surfaces there.
     */
    async layers(
        specs: readonly EntrySpec[],
        inputOf: (spec: EntrySpec) => Promise<TypesInput>,
        clock: StageClock,
        superseded: Superseded = neverSuperseded
    ): Promise<Map<string, RenderedEntryTypes>> {
        try {
            const held = this.#pipeline.heldEntry
            const first = specs.findIndex((spec) => spec.id === held)
            if (first > 0) {
                stopIfSuperseded(superseded)
                await this.ahead(
                    specs[first]!,
                    await inputOf(specs[first]!),
                    clock,
                    superseded
                )
            }
            const rendered = new Map<string, RenderedEntryTypes>()
            for (const spec of specs) {
                stopIfSuperseded(superseded)
                const { summary, theme, packageTokens } = await inputOf(spec)
                const { catalogue } = await clock.stage(
                    `${spec.id}: types`,
                    async () => {
                        const result = await this.#types.catalogue(
                            summary,
                            theme,
                            (probes) =>
                                this.#factsUnder(
                                    spec,
                                    summary,
                                    probes,
                                    clock,
                                    superseded
                                )
                        )
                        clock.note('catalogue', result.source)
                        return result
                    }
                )
                rendered.set(spec.id, { catalogue, packageTokens })
            }
            return rendered
        } finally {
            this.#types.forgetAhead()
        }
    }

    /**
     * Reads or renders an entry's catalogue layer now, while the host holds its state (architecture §8), for the next
     * `layers()`, which takes it at the entry's own turn and stores and memoizes it there. A failure is that layer's:
     * it is kept, raised at the entry's own turn in spec order (after the entries before it, as before), and no later
     * `ahead` asks the host. Only a superseded render stops here, as it would at the entry's turn.
     */
    async ahead(
        spec: EntrySpec,
        input: TypesInput,
        clock: StageClock,
        superseded: Superseded = neverSuperseded
    ): Promise<void> {
        await clock.stage(`${spec.id}: types`, async () => {
            try {
                const source = await this.#types.ahead(
                    input.summary,
                    input.theme,
                    (probes) =>
                        this.#factsUnder(
                            spec,
                            input.summary,
                            probes,
                            clock,
                            superseded
                        )
                )
                clock.note('ahead', source)
            } catch (error) {
                if (error instanceof SupersededWork) throw error
                clock.note('ahead', 'failed (raised at its turn)')
            }
        })
    }

    /** Drops what `ahead` kept that no turn took, failures included (`CatalogueCache.forgetAhead`). */
    forgetAhead(): void {
        this.#types.forgetAhead()
    }

    /**
     * The host's facts for `probes` under the entry's state, loading it again when the host holds another; a state
     * loaded again must be the revision's (`sameState`), else TX0001. Superseded,
     * it stops before each host request and instead of loading again: a host that answers `not-loaded` then
     * respawned for the waiting apply's edit, and the state on disk is that edit's, not the revision's.
     */
    async #factsUnder(
        spec: EntrySpec,
        summary: CatalogueSummary,
        probes: readonly string[],
        clock: StageClock,
        superseded: Superseded
    ): Promise<ProbeAnswers> {
        const ask = async (): Promise<ProbeAnswers> => {
            stopIfSuperseded(superseded)
            const loaded = await this.#pipeline.knowledge(spec, clock)
            // Loading the state again ran stages of its own: the probes and the render are this entry's types again.
            clock.resume(`${spec.id}: types`)
            if (!sameState(summary, loaded.summary)) {
                stopIfSuperseded(superseded)
                throw new TxError(
                    'TX0001',
                    `the Tailwind state of entry ${spec.id} changed after its revision was built`,
                    { entryId: spec.id, suggestedResolution: 'Build again.' }
                )
            }
            stopIfSuperseded(superseded)
            const { answers } = (await this.#pipeline.hostFacts(probes, clock))
                .result
            stopIfSuperseded(superseded)
            // Settled when the state read nothing the summary does not cover: a plugin that read a file or variable
            // for a class makes the answers a function of more than the summary.
            const now = (await this.#pipeline.stateReads()).result
            return {
                answers,
                settled: holdsReads(summary.reads ?? [], userStateReads(now)),
            }
        }
        try {
            return await ask()
        } catch (error) {
            if (!isNotLoaded(error)) throw error
            stopIfSuperseded(superseded)
            this.#pipeline.reset()
            return await ask()
        }
    }
}

/**
 * What an entry's types are rendered from: its summary, its projection's tokens with the surface of the state that
 * holds it, and the names `tx.packageTokens()` accepts. A revision's entry or a settled knowledge prefix.
 */
export function typesInput(entry: {
    readonly summary: CatalogueSummary
    readonly projection: ThemeTypesInput['projection']
    readonly surface: ThemeTypesInput['surface']
    readonly packageTokens: readonly PackageTokenTypes[]
}): TypesInput {
    return {
        summary: entry.summary,
        theme: { projection: entry.projection, surface: entry.surface },
        packageTokens: entry.packageTokens,
    }
}
