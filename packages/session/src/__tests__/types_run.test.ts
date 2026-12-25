/**
 * Unit tier: where a types render stops (architecture §8). A dev host's render after a commit stops at its next step once an
 * `apply` waits behind it: before each host request, instead of loading the next state again after `not-loaded`, and
 * instead of a TX0001 when a reload finds the edit's state. It writes nothing and forgets no loaded state. A render
 * nothing supersedes keeps its rule: `not-loaded` loads the entry's state again, and another digest is TX0001.
 */
import assert from 'node:assert/strict'
import {
    type CatalogueSummary,
    type FactOptions,
    type StateRead,
    TxError,
} from '@tailwind-x/model'
import { HostRequestError } from '@tailwind-x/tailwind'
import { describe, test } from 'vitest'
import type { EntryPipeline, EntrySpec } from '../pipeline/entry_pipeline.ts'
import { StageClock } from '../pipeline/stage_clock.ts'
import { SupersededWork } from '../pipeline/superseded.ts'
import { type TypesInput, TypesRun } from '../pipeline/types_run.ts'
import type { TypesStage } from '../types/types_stage.ts'

const SPEC = { id: 'app' } as EntrySpec
const summaryOf = (digest: string) => ({ digest }) as CatalogueSummary
const STYLESHEET: StateRead = ['stylesheet', 'sha256:a1']
const PLUGIN: StateRead = ['module', 'sha256:b1']
const PROPERTY: StateRead = ['file', 'sha256:c1']
/** A Level 2 summary: the knowledge `base` with the project state `reads`. */
function stateOf(base: string, reads: readonly StateRead[]): CatalogueSummary {
    const state: Pick<CatalogueSummary, 'digest' | 'base' | 'reads'> = {
        digest: `${base}+${reads.join()}`,
        base,
        reads: [...reads],
    }
    return state as CatalogueSummary
}
const notLoaded = () =>
    new HostRequestError({ reason: 'not-loaded', message: 'not loaded' })

/** A pipeline whose host answers each `hostFacts` from `replies` in turn; `knowledge` gives `digests` in turn. */
class FakePipeline {
    readonly calls: string[] = []
    readonly digests: (string | CatalogueSummary)[]
    readonly replies: (() => unknown)[]
    /** Whether a request asked for nearest classes. */
    suggested = false

    constructor(
        digests: (string | CatalogueSummary)[],
        replies: (() => unknown)[]
    ) {
        this.digests = digests
        this.replies = replies
    }
    async knowledge() {
        this.calls.push('knowledge')
        const next = this.digests.shift() ?? 'none'
        return {
            summary: typeof next === 'string' ? summaryOf(next) : next,
        }
    }
    async stateReads() {
        return { result: { entries: [], digest: 'sha256:none' } }
    }
    async hostFacts(
        _candidates: readonly string[],
        _clock: StageClock,
        options: FactOptions = {}
    ) {
        this.calls.push('facts')
        this.suggested ||= options.suggest === true
        const reply = this.replies.shift()!()
        return { result: { answers: reply } }
    }
    reset() {
        this.calls.push('reset')
    }
}

/** A types stage that needs probes for every catalogue and records each commit. */
class FakeTypes {
    commits = 0
    async catalogue(
        _summary: CatalogueSummary,
        _theme: unknown,
        ask: (probes: readonly string[]) => Promise<unknown>
    ) {
        await ask(['p-4'])
        return { catalogue: {}, source: 'rendered' }
    }
    async commit() {
        this.commits += 1
        return { written: [] }
    }
    forgetAhead() {}
}

function run(
    pipeline: FakePipeline,
    superseded: () => boolean,
    summary: CatalogueSummary = summaryOf('r1')
) {
    const types = new FakeTypes()
    const input: TypesInput = {
        summary,
        theme: {} as TypesInput['theme'],
        packageTokens: [],
    }
    const rendered = new TypesRun(
        types as unknown as TypesStage,
        pipeline as unknown as EntryPipeline
    ).render([SPEC], async () => input, new StageClock(), superseded)
    return { types, rendered }
}

describe('TypesRun', () => {
    test('nothing supersedes it: not-loaded loads the state again, and the render commits', async () => {
        const pipeline = new FakePipeline(
            ['r1', 'r1'],
            [
                () => {
                    throw notLoaded()
                },
                () => ({}),
            ]
        )
        const { types, rendered } = run(pipeline, () => false)
        await rendered
        assert.deepEqual(pipeline.calls, [
            'knowledge',
            'facts',
            'reset',
            'knowledge',
            'facts',
        ])
        assert.equal(types.commits, 1)
        assert.equal(
            pipeline.suggested,
            false,
            'a probe names no class, so it asks for no nearest ones'
        )
    })

    test('nothing supersedes it: a reload that finds another state is TX0001', async () => {
        const pipeline = new FakePipeline(
            ['r1', 'r2'],
            [
                () => {
                    throw notLoaded()
                },
            ]
        )
        const { types, rendered } = run(pipeline, () => false)
        await assert.rejects(rendered, (error: unknown) => {
            assert.ok(error instanceof TxError)
            assert.equal(error.diagnostic.code, 'TX0001')
            return true
        })
        assert.equal(types.commits, 0)
    })

    test('a reload that knows a read its revision’s load did not (a cached plugin’s, made while classifying) is the same state', async () => {
        const revision = stateOf('k1', [STYLESHEET, PLUGIN])
        const pipeline = new FakePipeline(
            [stateOf('k1', [STYLESHEET, PLUGIN, PROPERTY])],
            [() => ({})]
        )
        const { types, rendered } = run(pipeline, () => false, revision)
        await rendered
        assert.equal(types.commits, 1)
    })

    test('a reload whose stylesheet changed since its revision is TX0001, also when it knows more reads', async () => {
        const revision = stateOf('k1', [STYLESHEET, PLUGIN])
        const edited: StateRead = ['stylesheet', 'sha256:a2']
        for (const loaded of [
            stateOf('k1', [edited, PLUGIN, PROPERTY]),
            stateOf('k2', [STYLESHEET, PLUGIN, PROPERTY]),
        ]) {
            const pipeline = new FakePipeline([loaded], [() => ({})])
            const { types, rendered } = run(pipeline, () => false, revision)
            await assert.rejects(rendered, (error: unknown) => {
                assert.ok(error instanceof TxError)
                assert.equal(error.diagnostic.code, 'TX0001')
                return true
            })
            assert.equal(types.commits, 0)
        }
    })

    test('an apply waits after not-loaded: it stops instead of loading the next state, and keeps the loaded one', async () => {
        let waiting = false
        const pipeline = new FakePipeline(
            ['r1'],
            [
                () => {
                    waiting = true
                    throw notLoaded()
                },
            ]
        )
        const { types, rendered } = run(pipeline, () => waiting)
        await assert.rejects(rendered, SupersededWork)
        assert.deepEqual(pipeline.calls, ['knowledge', 'facts'])
        assert.equal(types.commits, 0)
    })

    test('an apply accepted during the reload: the edit state found is no TX0001', async () => {
        let waiting = false
        const pipeline = new FakePipeline(
            ['r1', 'r2'],
            [
                () => {
                    throw notLoaded()
                },
            ]
        )
        const knowledge = pipeline.knowledge.bind(pipeline)
        pipeline.knowledge = async () => {
            const answer = await knowledge()
            if (answer.summary.digest === 'r2') waiting = true
            return answer
        }
        const { types, rendered } = run(pipeline, () => waiting)
        await assert.rejects(rendered, SupersededWork)
        assert.deepEqual(pipeline.calls, [
            'knowledge',
            'facts',
            'reset',
            'knowledge',
        ])
        assert.equal(types.commits, 0)
    })

    test('an apply waits once the host answered: nothing is committed', async () => {
        let waiting = false
        const pipeline = new FakePipeline(
            ['r1'],
            [
                () => {
                    waiting = true
                    return {}
                },
            ]
        )
        const { types, rendered } = run(pipeline, () => waiting)
        await assert.rejects(rendered, SupersededWork)
        assert.equal(types.commits, 0)
    })

    test('superseded before it starts: no host request at all', async () => {
        const pipeline = new FakePipeline([], [])
        const { types, rendered } = run(pipeline, () => true)
        await assert.rejects(rendered, SupersededWork)
        assert.deepEqual(pipeline.calls, [])
        assert.equal(types.commits, 0)
    })
})

/**
 * Two entries, each with its own state; `held` is the entry whose state the host holds. `knowledge` of another entry
 * loads its state (`load <id>`); facts are asked under the held state and fail for the entries in `failing`.
 */
class TwoEntryPipeline {
    readonly calls: string[] = []
    readonly failing: Set<string>
    held: string | null

    constructor(held: string | null, failing: readonly string[] = []) {
        this.held = held
        this.failing = new Set(failing)
    }
    get heldEntry() {
        return this.held
    }
    async knowledge(spec: EntrySpec) {
        if (spec.id !== this.held) {
            this.calls.push(`load ${spec.id}`)
            this.held = spec.id
        }
        return { summary: summaryOf(spec.id) }
    }
    async stateReads() {
        return { result: { entries: [], digest: 'sha256:none' } }
    }
    async hostFacts() {
        this.calls.push(`facts ${this.held}`)
        if (this.failing.has(this.held!))
            throw new TxError('TX0004', `the facts of ${this.held} failed`)
        return { result: { answers: {} } }
    }
    reset() {
        this.calls.push('reset')
        this.held = null
    }
}

/**
 * A catalogue stage with `CatalogueCache`'s turn rule: a layer kept ahead is taken at its own turn, asking nothing; a
 * failure ahead is kept, raised at that turn, and no later `ahead` asks.
 */
class AheadTypes {
    readonly kept = new Map<
        string,
        { readonly digest: string } | { readonly failure: unknown }
    >()
    readonly turns: string[] = []
    #failed = false
    async ahead(
        summary: CatalogueSummary,
        _theme: unknown,
        ask: (probes: readonly string[]) => Promise<unknown>
    ) {
        if (this.kept.has(summary.digest)) return 'kept'
        if (this.#failed) return 'skipped'
        try {
            await ask(['p-4'])
        } catch (error) {
            this.#failed = true
            this.kept.set(summary.digest, { failure: error })
            throw error
        }
        this.kept.set(summary.digest, { digest: summary.digest })
        return 'rendered'
    }
    async catalogue(
        summary: CatalogueSummary,
        _theme: unknown,
        ask: (probes: readonly string[]) => Promise<unknown>
    ) {
        this.turns.push(summary.digest)
        const kept = this.kept.get(summary.digest)
        if (kept !== undefined) {
            this.kept.delete(summary.digest)
            if ('failure' in kept) throw kept.failure
            return { catalogue: kept, source: 'ahead' }
        }
        await ask(['p-4'])
        return { catalogue: { digest: summary.digest }, source: 'rendered' }
    }
    forgetAhead() {
        this.kept.clear()
        this.#failed = false
    }
}

const APP = { id: 'app' } as EntrySpec
const ADMIN = { id: 'admin' } as EntrySpec

function layersOf(
    pipeline: TwoEntryPipeline,
    superseded: () => boolean = () => false
) {
    const types = new AheadTypes()
    const layers = new TypesRun(
        types as unknown as TypesStage,
        pipeline as unknown as EntryPipeline
    ).layers(
        [APP, ADMIN],
        async (spec) => ({
            summary: summaryOf(spec.id),
            theme: {} as TypesInput['theme'],
            packageTokens: [],
        }),
        new StageClock(),
        superseded
    )
    return { types, layers }
}

describe('TypesRun: the held entry first (architecture §8)', () => {
    test('the entry whose state the host holds is rendered first, under that state; the layers keep spec order', async () => {
        const pipeline = new TwoEntryPipeline('admin')
        const { types, layers } = layersOf(pipeline)
        const rendered = await layers
        assert.deepEqual(pipeline.calls, [
            'facts admin',
            'load app',
            'facts app',
        ])
        assert.deepEqual([...rendered.keys()], ['app', 'admin'])
        assert.deepEqual(types.turns, ['app', 'admin'])
        assert.equal(types.kept.size, 0)
    })

    test('a held entry that comes first is rendered in its turn, as before', async () => {
        const pipeline = new TwoEntryPipeline('app')
        await layersOf(pipeline).layers
        assert.deepEqual(pipeline.calls, [
            'facts app',
            'load admin',
            'facts admin',
        ])
    })

    test('a failure ahead is raised at the entry’s own turn, after the entries before it, without asking again', async () => {
        const pipeline = new TwoEntryPipeline('admin', ['admin'])
        const { types, layers } = layersOf(pipeline)
        await assert.rejects(layers, /facts of admin/u)
        assert.deepEqual(pipeline.calls, [
            'facts admin',
            'load app',
            'facts app',
        ])
        assert.deepEqual(types.turns, ['app', 'admin'])
        assert.equal(types.kept.size, 0, 'forgotten when the render ends')
    })

    test('when both fail, the first entry’s failure is the one reported, as before', async () => {
        const pipeline = new TwoEntryPipeline('admin', ['app', 'admin'])
        await assert.rejects(layersOf(pipeline).layers, /facts of app/u)
        assert.deepEqual(pipeline.calls, [
            'facts admin',
            'load app',
            'facts app',
        ])
    })

    test('superseded ahead: the render stops and keeps nothing', async () => {
        let waiting = false
        const pipeline = new TwoEntryPipeline('admin')
        const hostFacts = pipeline.hostFacts.bind(pipeline)
        pipeline.hostFacts = async () => {
            waiting = true
            return hostFacts()
        }
        const { types, layers } = layersOf(pipeline, () => waiting)
        await assert.rejects(layers, SupersededWork)
        assert.deepEqual(pipeline.calls, ['facts admin'])
        assert.equal(types.kept.size, 0)
    })
})
