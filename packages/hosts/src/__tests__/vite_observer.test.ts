/**
 * The Vite plugin's private observer (`OBSERVER_KEY`, the repository playground): each mutation is announced and
 * closed once, numbered per session, with a copy of the revision it committed, or its failure with the committed
 * revision that stays and the revision the commit refused; the types event names the mutation whose revision the
 * work after the commit typed. TX's own writes (its `.tx/` types) begin none. An observer that throws changes nothing, a
 * plugin given none passes no stage listener to its session, and a value under the key that is not an observer is
 * refused at `tx()`.
 */
import assert from 'node:assert/strict'
import { TxError } from '@tailwind-x/model'
import type { FileChange, TxFileId, TxWatchPlan } from '@tailwind-x/session'
import { describe, test } from 'vitest'
import type {
    HostSession,
    HostSessionOptions,
    HostSessionRevision,
} from '../session_port.ts'
import {
    type ObservedEnd,
    type ObservedRevision,
    type ObservedStage,
    type ObservedStart,
    type ObservedTypes,
    OBSERVER_KEY,
    type TxViteObserver,
} from '../vite/observer.ts'
import { TxVitePlugin, type TxViteOptions } from '../vite/vite_plugin.ts'

const ROOT = '/repo/app'
const FILE = '/repo/app/src/a.ts'
const CSS = '/repo/app/src/app.css'

type Outcome = 'commit' | 'refuse' | 'throw'

/**
 * Each apply follows the next outcome: commit a new revision, build one the commit refuses, or throw while building.
 * A revision's `wallMs` is its apply's number, so a copy of it names it.
 */
class ScriptedSession implements HostSession {
    readonly root = ROOT
    readonly config = { file: `${ROOT}/tx.config.ts` }
    readonly generatedRoot = `${ROOT}/.tx`
    current: HostSessionRevision | null = null
    rejected: HostSessionRevision | null = null
    readonly applies: FileChange[][] = []
    readonly outcomes: Outcome[]
    /** The pending work after each commit, settled by the test. */
    readonly after: (() => void)[] = []

    constructor(outcomes: Outcome[]) {
        this.outcomes = outcomes
    }

    async apply(changes: readonly FileChange[]): Promise<HostSessionRevision> {
        this.applies.push([...changes])
        const outcome = this.outcomes.shift() ?? 'commit'
        const revision = this.#built(this.applies.length)
        if (outcome === 'commit') {
            this.current = revision
            this.rejected = null
            return revision
        }
        if (outcome === 'refuse') this.rejected = revision
        throw new TxError('TX1203', `the ${outcome} outcome`)
    }

    #built(number: number): HostSessionRevision {
        return {
            entries: new Map([
                [
                    'app',
                    {
                        spec: {
                            id: 'app',
                            css: CSS,
                            output: '/repo/app/out.css',
                        },
                        texts: new Map(),
                        inputs: new Set(),
                        links: new Map(),
                        candidates: [`p-${number}`],
                        css: `.p-${number}{}`,
                        tailwind: { version: '4.3.5' },
                        linked: { packages: [] },
                        diagnostics: [],
                        program: { files: new Map() },
                    },
                ],
            ]),
            diagnostics: [],
            stages: [{ stage: 'css', ms: number, notes: { entry: 'app' } }],
            wallMs: number,
        }
    }

    async renderTypes() {}

    /** Settled by the test: the render reports the types, then the work resolves. */
    afterCommit(work: {
        readonly warm: boolean
        readonly typed?: () => void
    }): Promise<void> {
        return new Promise((resolve) =>
            this.after.push(() => {
                work.typed?.()
                resolve()
            })
        )
    }

    css() {
        return ''
    }

    configuredEntries() {
        return [{ id: 'app', css: CSS }]
    }

    watchPlan(): TxWatchPlan {
        return {
            files: [CSS as TxFileId],
            contexts: [
                {
                    root: ROOT as TxFileId,
                    directory: ROOT as TxFileId,
                    include: ['src/**/*'],
                    exclude: [],
                },
            ],
        }
    }

    transform() {
        return null
    }

    async dispose() {}
}

type Heard =
    | { readonly kind: 'start'; readonly event: ObservedStart }
    | { readonly kind: 'end'; readonly event: ObservedEnd }
    | { readonly kind: 'types'; readonly event: ObservedTypes }

/** Every event, in order. */
class Recorder implements TxViteObserver {
    readonly heard: Heard[] = []

    start(event: ObservedStart) {
        this.heard.push({ kind: 'start', event })
    }

    end(event: ObservedEnd) {
        this.heard.push({ kind: 'end', event })
    }

    types(event: ObservedTypes) {
        this.heard.push({ kind: 'types', event })
    }
}

/** A revision copy's apply number (`wallMs`), or `null`. */
const numberOf = (revision: ObservedRevision | null) =>
    revision === null ? null : revision.wallMs

/** An event as a comparable line. */
function line(
    heard: Heard
): readonly (string | number | null | readonly string[])[] {
    if (heard.kind === 'start')
        return ['start', heard.event.n, heard.event.phase, heard.event.files]
    if (heard.kind === 'types') return ['types', heard.event.n]
    const { event } = heard
    if (event.status === 'committed')
        return ['end', event.n, 'committed', numberOf(event.revision)]
    const failure =
        event.failure.kind === 'diagnostics'
            ? event.failure.diagnostics.map((diagnostic) => diagnostic.code)
            : [event.failure.message]
    return [
        'end',
        event.n,
        'failed',
        numberOf(event.committed),
        numberOf(event.refused),
        failure,
    ]
}

/** A dev server's plugin over `session` with `options`; its session factory's options are kept. */
async function served(session: ScriptedSession, options: TxViteOptions) {
    const started: HostSessionOptions[] = []
    const plugin = new TxVitePlugin(options, async (given) => {
        started.push(given)
        return session
    })
    const hooks = Object.assign({}, ...plugin.plugins()) as unknown as {
        configResolved(config: unknown): void
        buildStart(this: unknown): Promise<void>
        hotUpdate(this: unknown, options: unknown): Promise<unknown>
    }
    hooks.configResolved({
        root: ROOT,
        command: 'serve',
        logger: { error() {} },
    })
    await hooks.buildStart.call({ environment: {} })
    const graph = { getModulesByFile: () => undefined }
    const update = (file: string, timestamp: number) =>
        hooks.hotUpdate.call(
            { environment: { moduleGraph: graph } },
            { file, type: 'update', timestamp, modules: [] }
        )
    const edit = (timestamp: number) => update(FILE, timestamp)
    return { started, edit, update }
}

/** `tx()`'s options with `observer` under the private key, as the playground passes them. */
const observing = (observer: unknown): TxViteOptions =>
    ({ [OBSERVER_KEY]: observer }) as TxViteOptions

describe("the Vite plugin's private observer", () => {
    test('each mutation is announced and closed once: committed, refused at commit, thrown while building', async () => {
        const session = new ScriptedSession([
            'commit',
            'commit',
            'refuse',
            'throw',
            'commit',
        ])
        const recorder = new Recorder()
        const { edit } = await served(session, observing(recorder))
        for (const timestamp of [1, 2, 3, 4]) await edit(timestamp)
        assert.deepEqual(recorder.heard.map(line), [
            ['start', 1, 'start', []],
            ['end', 1, 'committed', 1],
            ['start', 2, 'apply', [FILE]],
            ['end', 2, 'committed', 2],
            ['start', 3, 'apply', [FILE]],
            ['end', 3, 'failed', 2, 3, ['TX1203']],
            ['start', 4, 'apply', [FILE]],
            // The build threw: no revision of its own; the earlier refused one is not reported again.
            ['end', 4, 'failed', 2, null, ['TX1203']],
            ['start', 5, 'apply', [FILE]],
            ['end', 5, 'committed', 5],
        ])
    })

    test("TX's own writes under the generated root begin no mutation: the first edit after the start is mutation 2", async () => {
        const session = new ScriptedSession([])
        const recorder = new Recorder()
        const { edit, update } = await served(session, observing(recorder))
        await update(`${ROOT}/.tx/env.d.ts`, 1)
        await update(`${ROOT}/.tx/types/entries.d.ts`, 2)
        await edit(3)
        assert.deepEqual(session.applies, [
            [],
            [{ file: FILE, kind: 'change' }],
        ])
        assert.deepEqual(
            recorder.heard.filter((heard) => heard.kind === 'start').map(line),
            [
                ['start', 1, 'start', []],
                ['start', 2, 'apply', [FILE]],
            ]
        )
    })

    test('a committed revision is copied whole, and the copy is not the engine object', async () => {
        const session = new ScriptedSession(['commit'])
        const recorder = new Recorder()
        await served(session, observing(recorder))
        const end = recorder.heard.find((heard) => heard.kind === 'end')
        assert.ok(end?.kind === 'end' && end.event.status === 'committed')
        assert.deepEqual(end.event.revision, {
            entries: [
                {
                    id: 'app',
                    cssEntry: CSS,
                    css: '.p-1{}',
                    candidates: ['p-1'],
                    tailwind: '4.3.5',
                    diagnostics: [],
                },
            ],
            diagnostics: [],
            stages: [{ stage: 'css', ms: 1, notes: { entry: 'app' } }],
            wallMs: 1,
        })
        const engine = session.current!.entries.get('app')!
        assert.notEqual(
            end.event.revision.entries[0]!.candidates,
            engine.candidates
        )
    })

    test('the types event names the mutation whose revision is committed when its types are rendered, once', async () => {
        const session = new ScriptedSession(['commit', 'commit', 'commit'])
        const recorder = new Recorder()
        const { edit } = await served(session, observing(recorder))
        await edit(1)
        await edit(2)
        // The renders after commits 1 to 3 run while commit 3 is current: its types are on disk, announced once.
        for (const resolve of session.after) resolve()
        await new Promise((resolve) => setTimeout(resolve, 0))
        assert.deepEqual(
            recorder.heard.filter((heard) => heard.kind === 'types').map(line),
            [['types', 3]]
        )
    })

    test('an observer that throws from every method changes nothing the plugin does', async () => {
        const throwing: TxViteObserver = {
            start() {
                throw new Error('start')
            },
            stage() {
                throw new Error('stage')
            },
            end() {
                throw new Error('end')
            },
            types() {
                throw new Error('types')
            },
        }
        const runs = []
        for (const options of [{}, observing(throwing)]) {
            const session = new ScriptedSession(['commit', 'refuse', 'commit'])
            const { started, edit } = await served(session, options)
            const answers = [await edit(1), await edit(2)]
            for (const resolve of session.after) resolve()
            await new Promise((resolve) => setTimeout(resolve, 0))
            started[0]?.onStage?.({ stage: 'analyze', ms: 1, notes: {} })
            runs.push({
                applies: session.applies,
                answers,
                committed: session.current?.wallMs ?? null,
            })
        }
        assert.deepEqual(runs[1], runs[0])
    })

    test('without an observer the session gets no stage listener; with one, its stages reach the observer', async () => {
        const plain = await served(new ScriptedSession([]), {})
        assert.equal('onStage' in plain.started[0]!, false)
        const heard: ObservedStage[] = []
        const stages: TxViteObserver = {
            stage: (timing) => {
                heard.push(timing)
            },
        }
        const observed = await served(
            new ScriptedSession([]),
            observing(stages)
        )
        observed.started[0]!.onStage!({
            stage: 'css',
            ms: 3,
            notes: { entry: 'app' },
        })
        assert.deepEqual(heard, [
            { stage: 'css', ms: 3, notes: { entry: 'app' } },
        ])
    })

    test('a value under the key that is not an observer is refused at tx()', () => {
        for (const value of [42, 'observer', null, { end: 'not a function' }])
            assert.throws(
                () =>
                    new TxVitePlugin(
                        observing(value),
                        async () => new ScriptedSession([])
                    ),
                (error: unknown) =>
                    error instanceof TxError &&
                    error.diagnostic.code === 'TX0001'
            )
    })
})
