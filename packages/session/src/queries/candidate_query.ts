import {
    type CatalogueSummary,
    type CommittedRuleSheet,
    type ReadEntry,
    type ReadSet,
    sameKnowledge,
    type ThemeProjection,
    TxError,
} from '@tailwind-x/model'
import { FileReadSetCheck, type ReadSetCheck } from '@tailwind-x/tailwind'
import type {
    TxCandidateKind,
    TxCandidateResults,
    TxCatalogueAnswer,
} from '../api/contracts.ts'
import type { StateView } from '../knowledge/state_view.ts'
import type { EntryPipeline, EntrySpec } from '../pipeline/entry_pipeline.ts'
import { isNotLoaded } from '../pipeline/host_errors.ts'
import { StageClock } from '../pipeline/stage_clock.ts'
import {
    catalogueOf,
    extractKindResult,
    factsOf,
    orderOf,
} from './candidate_results.ts'
import { readKey } from './committed_reads.ts'

export { catalogueOf, factsOf }

/**
 * Read kinds whose bytes the child holds for the life of its state (`module` in Node’s module cache, `stylesheet` in
 * the state’s loader cache, `manifest` in resolution cache, `env` in the child’s spawn environment). Plugin `fs` reads
 * (`file`, `directory`, `exists`, `link`) can be re-read from disk during a query and are always re-hashed after the
 * answer. User stylesheets are excluded from the host’s preflight check (`everyRead: false`), so they are always
 * re-hashed too.
 */
const HELD_BY_CHILD: ReadonlySet<ReadEntry['kind']> = new Set([
    'module',
    'stylesheet',
    'manifest',
    'env',
])

/** A state whose `stateReads` already matched `committedReads` on `pid` under process `digest`. */
interface VerifiedState {
    readonly committedReads: readonly ReadEntry[]
    readonly view: StateView
    readonly pid: number
    readonly digest: string
}

/** The state a query answers for: the committed revision's entry, as its run loaded it, in the project at `root`. */
export interface CommittedState {
    readonly root: string
    /** Its catalogue; the knowledge the host answers from has the same digest. */
    readonly summary: CatalogueSummary
    /**
     * Everything the entry's state had read when its run ended (`CommittedReads`): environment variables and every
     * file, module and listing, a plugin's reads while classes compile and a shared module's reads for another state
     * included; `null` when unknown (the host respawned).
     */
    readonly reads: readonly ReadEntry[] | null
    /** Its theme projection; the `tailwind` half is the rest of that key. */
    readonly projection: ThemeProjection
    /** The entry's actual committed CSS and the candidates it was built for. */
    readonly ruleSheet: CommittedRuleSheet
}

/**
 * Candidate queries on an entry's committed state (session reference F): validate, classify, order, facts or rules,
 * answered by the user-code host from that state, which includes the entry's theme projection. Each call answers fresh
 * and holds nothing. It answers from no other state. The state's identity is its input identity: everything the entry's state
 * had read when its run ended (environment variables, a plugin's reads while classes compile, what a module shared with
 * another entry's state read for it; another entry's own stylesheet, plugin or variable never; `CommittedReads`), with
 * each digest, and the projection's Tailwind half, recorded with the committed revision. A catalogue digest alone is
 * not it: a plugin whose utilities take arbitrary values only names no class. So
 * the state the pipeline settles (the one the host holds, or one loaded again from the disk) must have the committed
 * projection half and catalogue knowledge (`sameKnowledge`: the digest without the project's reads, which follow),
 * the host answers only from the child that loaded it, and once the host
 * answered, every committed read must still hold on the disk and the answering state's own reads must agree with them
 * (it read nothing the committed run read with other bytes: a save undone while a child loaded the state again leaves
 * the disk as committed, not that child's answer). A read the committed run recorded that the answering state has not
 * made is no contradiction: a module another entry's state imported first can carry reads a fresh child makes only
 * once a class needs them (a file, or a module it requires), and the disk holds the committed bytes of each. A
 * relative import's binding is a read too (the names tried before the chosen one, where that one leads), so a link
 * pointed at another file since, or an earlier name created since, is a changed read on the disk, whatever the old
 * target holds. A child that respawned
 * since (a file the state read changed, or the child stopped; a standby holds Level 1 alone) answers `not-loaded`, and
 * the state is loaded again from the disk once. Any of these failing, a second respawn, a state that no longer loads
 * (a plugin saved mid-edit), or a host failure while answering once a committed read moved, throws TX0001 "changed
 * after the committed revision", with the failure as its `details.cause`.
 */
/** The read set the host's preflight check verified against disk in the current call. */
export interface VerifiedHostReads {
    readonly root: string
    readonly readSet: ReadSet
    readonly pid: number
}

type CandidateQueryPipeline = Pick<
    EntryPipeline,
    'knowledge' | 'reset' | 'hostFacts' | 'stateReads'
>

export class CandidateQuery {
    readonly #pipeline: CandidateQueryPipeline
    readonly #reads: ReadSetCheck
    readonly #hostInstance: (() => number | undefined) | undefined
    readonly #consumeVerifiedReads: (() => VerifiedHostReads | null) | undefined
    #verified: VerifiedState | null = null

    constructor(
        pipeline: CandidateQueryPipeline,
        reads: ReadSetCheck = new FileReadSetCheck(process.env, {
            everyRead: true,
        }),
        hostInstance?: () => number | undefined,
        consumeVerifiedReads?: () => VerifiedHostReads | null
    ) {
        this.#pipeline = pipeline
        this.#reads = reads
        this.#hostInstance = hostInstance
        this.#consumeVerifiedReads = consumeVerifiedReads
    }

    answer<K extends TxCandidateKind>(
        spec: EntrySpec,
        committed: CommittedState,
        kinds: readonly K[],
        candidates: readonly string[]
    ): Promise<Readonly<{ [P in K]: readonly TxCandidateResults[P][] }>> {
        return this.#run(spec, committed, (summary, clock, digests) =>
            this.#results(
                summary,
                kinds,
                candidates,
                clock,
                committed.ruleSheet,
                digests
            )
        )
    }

    catalogue(
        spec: EntrySpec,
        committed: CommittedState
    ): Promise<Pick<TxCatalogueAnswer, 'classes' | 'variants'>> {
        return this.#run(spec, committed, (summary, clock, digests) =>
            catalogueOf(summary, (classes) =>
                this.#order(classes, clock, digests)
            )
        )
    }

    async #run<T>(
        spec: EntrySpec,
        committed: CommittedState,
        answer: (
            summary: CatalogueSummary,
            clock: StageClock,
            digests: string[]
        ) => Promise<T>
    ): Promise<T> {
        try {
            return await this.#answer(spec, committed, answer)
        } catch (error) {
            if (!isNotLoaded(error)) throw error
        }
        this.#pipeline.reset()
        try {
            return await this.#answer(spec, committed, answer)
        } catch (error) {
            if (isNotLoaded(error)) throw changed(spec)
            throw error
        }
    }

    /**
     * The entry's state as the pipeline settles it (the one the host holds, or loaded again from the disk). A load that
     * fails is the refusal: the disk no longer holds a state, so not the committed one; the pipeline then holds none.
     * `not-loaded` goes to `answer`, which loads the state again once.
     */
    async #settled(spec: EntrySpec, clock: StageClock) {
        try {
            return await this.#pipeline.knowledge(spec, clock)
        } catch (error) {
            if (isNotLoaded(error)) throw error
            this.#pipeline.reset()
            throw changed(spec, error)
        }
    }

    async #answer<T>(
        spec: EntrySpec,
        committed: CommittedState,
        answer: (
            summary: CatalogueSummary,
            clock: StageClock,
            digests: string[]
        ) => Promise<T>
    ): Promise<T> {
        const clock = new StageClock()
        const { summary, view, projection } = await this.#settled(spec, clock)
        // The knowledge alone: the committed reads are checked by path once the host answered, and name what moved.
        if (
            !sameKnowledge(committed.summary, summary) ||
            projection.tailwind !== committed.projection.tailwind
        )
            throw changed(spec)
        const digests: string[] = []
        const result = await answer(summary, clock, digests).then(
            (value) => ({ kind: 'answered' as const, value }),
            (error: unknown) => {
                if (isNotLoaded(error)) throw error
                return { kind: 'failed' as const, error }
            }
        )
        // A host failure while answering (a plugin reading a file saved mid-edit) is the refusal when a committed read
        // moved; with every read intact it is the host's own, as it is.
        const moved =
            this.#moved(committed, result.kind === 'answered') ??
            (await this.#contradicted(
                committed,
                view,
                digests,
                result.kind === 'answered'
            ))
        if (moved !== null)
            throw changed(spec, result.kind === 'failed' ? result.error : moved)
        if (result.kind === 'failed') throw result.error
        return result.value
    }

    /**
     * What the state that answered contradicts of the committed run, or `null`: a read it made of other bytes than the
     * committed run's. A child that loaded the state again while a file was saved, and read the save before it was
     * undone, answered (or failed, on a save that does not parse) from bytes the disk no longer shows: its own reads say
     * so. A child the host replaced since the answer holds no state, and the host answers `not-loaded` for its reads:
     * after an answer that is the refusal, since nothing vouches for the state that answered; after a host failure it
     * says nothing, and the failure is reported as it is.
     */
    async #contradicted(
        committed: CommittedState,
        view: StateView,
        digests: readonly string[],
        answered: boolean
    ): Promise<string | null> {
        const pid = this.#hostInstance?.()
        const uniform =
            digests.length > 0 &&
            digests.every((digest) => digest === digests[0])
        if (
            answered &&
            pid !== undefined &&
            committed.reads !== null &&
            uniform &&
            this.#verified !== null &&
            this.#verified.committedReads === committed.reads &&
            this.#verified.view === view &&
            this.#verified.pid === pid &&
            this.#verified.digest === digests[0]
        )
            return null
        let reply: Awaited<ReturnType<EntryPipeline['stateReads']>>
        try {
            reply = await this.#pipeline.stateReads()
        } catch (error) {
            this.#verified = null
            if (!answered) return null
            return error instanceof Error ? error.message : String(error)
        }
        const now = new Map(
            reply.result.entries.map((entry) => [readKey(entry), entry.digest])
        )
        for (const entry of committed.reads ?? []) {
            const key = readKey(entry)
            if (now.has(key) && now.get(key) !== entry.digest) {
                this.#verified = null
                return `${entry.path} changed`
            }
        }
        const afterPid = this.#hostInstance?.()
        if (
            answered &&
            pid !== undefined &&
            afterPid === pid &&
            committed.reads !== null &&
            uniform &&
            digests[0] === reply.readSetDigest
        )
            this.#verified = {
                committedReads: committed.reads,
                view,
                pid,
                digest: reply.readSetDigest,
            }
        return null
    }

    /** What no longer holds of the committed run's reads, or `null` when every one does. */
    #moved(committed: CommittedState, answered: boolean): string | null {
        const verified = this.#consumeVerifiedReads?.() ?? null
        if (committed.reads === null)
            return "the committed run's reads are unknown"
        let entries: readonly ReadEntry[] = committed.reads
        if (
            answered &&
            verified !== null &&
            verified.root === committed.root &&
            verified.pid === this.#hostInstance?.()
        ) {
            const checked = new Map<string, string | null>()
            for (const entry of verified.readSet.entries)
                if (
                    HELD_BY_CHILD.has(entry.kind) &&
                    !(entry.kind === 'stylesheet' && entry.scope === 'user')
                )
                    checked.set(readKey(entry), entry.digest)
            const remaining: ReadEntry[] = []
            for (const entry of committed.reads) {
                const key = readKey(entry)
                if (!checked.has(key) || checked.get(key) !== entry.digest)
                    remaining.push(entry)
            }
            if (remaining.length === 0) return null
            entries = remaining
        }
        const read = this.#reads.firstChanged(committed.root, {
            entries,
            digest: '',
        })
        return read === null ? null : `${read.path} changed`
    }

    /** One bundle, ordered by the loaded host’s stylesheet rank authority. */
    async #order(
        candidates: readonly string[],
        clock: StageClock,
        digests: string[]
    ): Promise<(number | null)[]> {
        const reply = await this.#pipeline.hostFacts([], clock, {
            bundles: [candidates],
        })
        digests.push(reply.readSetDigest)
        return orderOf(candidates, reply.result.orders[0] ?? [])
    }

    /** Candidate-query kinds answered in one host round trip. */
    async #results<K extends TxCandidateKind>(
        summary: CatalogueSummary,
        kinds: readonly K[],
        candidates: readonly string[],
        clock: StageClock,
        committedRules: CommittedRuleSheet,
        digests: string[]
    ): Promise<Readonly<{ [P in K]: readonly TxCandidateResults[P][] }>> {
        const requested = new Set<TxCandidateKind>(kinds)
        const needAnswers =
            requested.has('validate') ||
            requested.has('facts') ||
            requested.has('classify')
        const needForms = requested.has('validate')
        const needRules = requested.has('rules')
        const needOrder = requested.has('order')
        const reply = await this.#pipeline.hostFacts(
            needAnswers || needForms || needRules ? [...candidates] : [],
            clock,
            {
                answers: needAnswers,
                ...(needForms ? { forms: true } : {}),
                ...(needRules ? { rules: true, committedRules } : {}),
                ...(needOrder ? { bundles: [candidates] } : {}),
            }
        )
        digests.push(reply.readSetDigest)
        const forms = reply.result.forms
        const out: Partial<
            Record<
                TxCandidateKind,
                readonly TxCandidateResults[TxCandidateKind][]
            >
        > = {}
        for (const kind of requested) {
            out[kind] = Object.freeze(
                extractKindResult(
                    kind,
                    summary,
                    candidates,
                    reply.result,
                    forms
                )
            )
        }
        return Object.freeze(out) as Readonly<{
            [P in K]: readonly TxCandidateResults[P][]
        }>
    }
}

/** The refusal of a query whose entry's Tailwind state is no longer the committed one; `cause` is what stopped it. */
function changed(spec: EntrySpec, cause?: unknown): TxError {
    return new TxError(
        'TX0001',
        `the Tailwind state of entry ${spec.id} changed after the committed revision`,
        {
            entryId: spec.id,
            suggestedResolution:
                'Apply the change first; a candidate query answers for the committed revision.',
            ...(cause === undefined
                ? {}
                : {
                      details: {
                          cause:
                              cause instanceof Error
                                  ? cause.message
                                  : String(cause),
                      },
                  }),
        }
    )
}
