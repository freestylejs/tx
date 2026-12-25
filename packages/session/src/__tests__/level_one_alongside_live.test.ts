/**
 * Live tier: a load runs Level 1 in the user-code host and the analysis of the entry's files in the session's process
 * at the same time, as one stage (architecture §3.2); the entry's own files are read, analyzed and resolved while the state
 * loads. Both finish before either fails, and Level 1's failure is the one reported, as when they run in turn.
 *
 * The proof does not depend on the machine's speed: the held Level 1 waits until the analysis asks the resolver. Run
 * at the same time, the analysis gets there first; run in turn, it waits for Level 1, the wait runs out (`BOUND_MS`)
 * and Level 1 answers first.
 */
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { type TailwindHost, TxError } from '@tailwind-x/model'
import {
    ChildTailwindHost,
    defaultChildEntry,
    NodeHostSpawner,
} from '@tailwind-x/tailwind'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import type { ResolveRequest } from '../resolver/protocol.ts'
import {
    ChildResolverClient,
    type ResolverClient,
    ResolverUnavailableError,
} from '../resolver/resolver_client.ts'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const FILES = {
    'tx.config.ts': `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'],
        output: './dist/app.css',
      },
    },
}
`,
    'src/styles.css': '@import "tailwindcss";\n',
    // A relative import: the analysis resolves it through the resolver child (the facade import is not resolved).
    'src/button.ts': `import { tx } from '@tailwind-x/core'
import { label } from './label'

export const s = tx.create({ base: { padding: 'p-4' } })
export const text = label
`,
    'src/label.ts': "export const label = 'Save'\n",
}

const BOUND_MS = 20_000

/** Settles when the resolver is first asked. */
class FirstResolution {
    readonly asked: Promise<void>
    #settle: () => void = () => {}

    constructor() {
        this.asked = new Promise((resolve) => {
            this.#settle = resolve
        })
    }

    settle(): void {
        this.#settle()
    }
}

/**
 * The real host, its `level1` request held until the resolver is first asked (at most `BOUND_MS`), then answered, or
 * failed with `failure`, and logged.
 */
function heldLevelOne(
    root: string,
    events: string[],
    resolution: FirstResolution,
    failure: Error | null = null
): TailwindHost {
    const host = new ChildTailwindHost({
        spawner: new NodeHostSpawner(defaultChildEntry(), root),
    })
    return new Proxy(host, {
        get(target, key) {
            const value: unknown = Reflect.get(target, key, target)
            if (key !== 'level1')
                return typeof value === 'function' ? value.bind(target) : value
            return async (...args: Parameters<TailwindHost['level1']>) => {
                events.push('level 1 asked')
                const bound = new AbortController()
                await Promise.race([
                    resolution.asked,
                    delay(BOUND_MS, undefined, { signal: bound.signal }).catch(
                        () => {}
                    ),
                ])
                bound.abort()
                if (failure !== null) {
                    events.push('level 1 failed')
                    throw failure
                }
                const reply = await target.level1(...args)
                events.push('level 1 answered')
                return reply
            }
        },
    })
}

/** The real resolver, each call logged and settling `resolution`; `unavailable`: every call fails at once (TX1810). */
class LoggedResolver implements ResolverClient {
    readonly #inner: ResolverClient
    readonly #events: string[]
    readonly #resolution: FirstResolution
    readonly #unavailable: boolean

    constructor(
        root: string,
        events: string[],
        resolution: FirstResolution,
        unavailable = false
    ) {
        this.#inner = new ChildResolverClient({ cwd: root })
        this.#events = events
        this.#resolution = resolution
        this.#unavailable = unavailable
    }

    resolve(requests: readonly ResolveRequest[]) {
        this.#events.push('resolved')
        this.#resolution.settle()
        if (this.#unavailable)
            return Promise.reject(
                new ResolverUnavailableError('planted', requests)
            )
        return this.#inner.resolve(requests)
    }

    close(): void {
        this.#inner.close()
    }
}

describe.each(EDGES)(
    'Level 1 alongside the analysis on %s',
    { timeout: 120_000 },
    (edge) => {
        test('the files are analyzed while the host builds Level 1, in one stage', async () => {
            const root = edgeProject(edge, FILES)
            const events: string[] = []
            const resolution = new FirstResolution()
            const session = await Session.start({
                root,
                store: 'bypass',
                css: 'served',
                host: heldLevelOne(root, events, resolution),
                resolver: new LoggedResolver(root, events, resolution),
            })
            try {
                const revision = await session.build()
                assert.deepEqual(revision.diagnostics, [])
                // In turn, the first resolution would come after Level 1's answer.
                const resolved = events.indexOf('resolved')
                assert.ok(resolved >= 0, events.join(', '))
                assert.ok(
                    resolved < events.indexOf('level 1 answered'),
                    events.join(', ')
                )
                const id = session.config.defaultEntry
                const names = revision.stages.map((stage) => stage.stage)
                assert.ok(
                    names.includes(`${id}: level 1, analyze`),
                    names.join()
                )
                assert.ok(!names.includes(`${id}: analyze`), names.join())
                const notes = revision.stages.find(
                    (stage) => stage.stage === `${id}: level 1, analyze`
                )!.notes
                assert.ok(Number(notes.modules) >= 1)
                assert.equal(notes['level 1'], 'none')
            } finally {
                await session.dispose()
            }
        })

        test('when both fail, Level 1 is reported, though the analysis failed first', async () => {
            const root = edgeProject(edge, FILES)
            const events: string[] = []
            const resolution = new FirstResolution()
            const session = await Session.start({
                root,
                store: 'bypass',
                css: 'served',
                host: heldLevelOne(
                    root,
                    events,
                    resolution,
                    new TxError('TX1402', 'planted Level 1 failure')
                ),
                resolver: new LoggedResolver(root, events, resolution, true),
            })
            try {
                await assert.rejects(
                    session.build(),
                    (error: unknown) =>
                        error instanceof TxError &&
                        error.diagnostic.code === 'TX1402' &&
                        error.message.includes('planted Level 1 failure')
                )
                // Both ran: the analysis asked the resolver while the state loaded and again beside Level 1, failing at
                // once each time (a failed answer is not kept); Level 1 failed only after it.
                assert.equal(
                    events.filter((event) => event === 'resolved').length,
                    2,
                    events.join(', ')
                )
                assert.ok(
                    events.lastIndexOf('resolved') <
                        events.indexOf('level 1 failed') &&
                        events.indexOf('level 1 asked') <
                            events.indexOf('level 1 failed'),
                    events.join(', ')
                )
            } finally {
                await session.dispose()
            }
        })
    }
)
