/**
 * The Vite host puts the session's watch plan on Vite's watcher (session reference §14 Live), HMR on or off: each
 * committed revision's planned files and context directories outside the Vite root are added (not one that holds the
 * root: Vite watches the root), and a file that leaves the plan is unwatched unless Vite holds it as a module or it lies
 * in a directory the watch added. A planned file whose directory does not exist yet is watched through the first
 * missing directory on its path. A directory the watch added is never unwatched: the watcher would ignore everything
 * under it.
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import type { FileChange, TxWatchPlan } from '@tailwind-x/session'
import { describe, test } from 'vitest'
import type { HostSession, HostSessionRevision } from '../session_port.ts'
import { PlanWatch } from '../vite/plan_watch.ts'
import { TxVitePlugin } from '../vite/vite_plugin.ts'

const ROOT = '/repo/app'
const CONFIG = '/repo/app/tx.config.ts'
const INDEX = '/repo/kit/dist/tx/app.txm'
const OTHER_INDEX = '/repo/other/dist/tx/app.txm'
const SHARED = '/repo/shared/theme.css'

/** Each apply commits a new revision whose plan is the next of `plans`. */
class PlannedSession implements HostSession {
    readonly root = ROOT
    readonly config = { file: CONFIG }
    readonly generatedRoot = `${ROOT}/.tx`
    current: HostSessionRevision | null = null
    readonly rejected = null
    readonly applies: FileChange[][] = []
    readonly plans: TxWatchPlan[]
    #plan: TxWatchPlan = plan([CONFIG])

    constructor(plans: TxWatchPlan[]) {
        this.plans = plans
    }

    async apply(changes: readonly FileChange[]) {
        this.applies.push([...changes])
        this.#plan = this.plans.shift() ?? this.#plan
        this.current = {
            entries: new Map(),
            diagnostics: [],
            stages: [],
            wallMs: 0,
        }
        return this.current
    }

    async renderTypes() {}

    async afterCommit() {}

    css() {
        return ''
    }

    configuredEntries() {
        return []
    }

    watchPlan() {
        return this.#plan
    }

    transform() {
        return null
    }

    async dispose() {}
}

/** Vite's watcher: its events, and every `add` and `unwatch` call. */
class Watcher extends EventEmitter {
    readonly added: string[][] = []
    readonly unwatched: string[][] = []

    add(paths: string[]) {
        this.added.push([...paths])
    }

    unwatch(paths: string[]) {
        this.unwatched.push([...paths])
    }
}

/** A plan of `files` and context directories, as the session spells them. */
const plan = (
    files: readonly string[],
    contexts: readonly string[] = []
): TxWatchPlan =>
    ({
        files,
        contexts: contexts.map((directory) => ({
            directory,
            root: directory,
            include: ['**/*.ts'],
            exclude: [],
        })),
    }) as unknown as TxWatchPlan

/** A dev server's plugin with `hmr` (absent: Vite's default), after its first commit; `held` are module files. */
async function served(
    plans: TxWatchPlan[],
    hmr?: boolean,
    held: readonly string[] = []
) {
    const session = new PlannedSession(plans)
    const plugin = new TxVitePlugin({}, async () => session)
    const hooks = Object.assign({}, ...plugin.plugins()) as unknown as {
        configResolved(config: unknown): void
        configureServer(server: unknown): void
        buildStart(this: unknown): Promise<void>
        hotUpdate(this: unknown, options: unknown): Promise<unknown>
    }
    const logged: string[] = []
    hooks.configResolved({
        root: ROOT,
        command: 'serve',
        logger: { error: (text: string) => logged.push(text) },
    })
    const watcher = new Watcher()
    const graph = {
        getModulesByFile: (file: string) =>
            held.includes(file) ? [{ file }] : undefined,
        invalidateModule() {},
    }
    hooks.configureServer({
        config: { server: hmr === undefined ? {} : { hmr } },
        watcher,
        environments: { client: { moduleGraph: graph } },
    })
    await hooks.buildStart.call({ environment: {} })
    const hotUpdate = (file: string) =>
        hooks.hotUpdate.call(
            { environment: { moduleGraph: graph } },
            { file, type: 'update', timestamp: Date.now(), modules: [] }
        )
    return { session, plugin, watcher, hotUpdate, logged }
}

describe("the Vite host's watch of the session's plan", () => {
    test('the first revision adds its planned files and contexts outside the root, HMR on and off', async () => {
        for (const hmr of [undefined, true, false]) {
            const { watcher } = await served(
                [
                    plan(
                        [CONFIG, '/repo/app/src/app.css', INDEX, SHARED],
                        ['/repo/app/src', '/repo/kit/src', '/repo']
                    ),
                ],
                hmr
            )
            assert.deepEqual(
                watcher.added,
                [[INDEX, SHARED, '/repo/kit/src']],
                `hmr ${String(hmr)}: outside the root only; a directory holding the root is Vite's`
            )
            assert.deepEqual(watcher.unwatched, [])
        }
    })

    test("a registered index's event is applied, and a revision that changes the plan adds and unwatches", async () => {
        const { session, watcher, hotUpdate } = await served(
            [
                plan([CONFIG, INDEX, SHARED]),
                plan([CONFIG, OTHER_INDEX, SHARED]),
            ],
            undefined
        )
        assert.deepEqual(watcher.added, [[INDEX, SHARED]])
        await hotUpdate(INDEX)
        assert.deepEqual(session.applies.at(-1), [
            { file: INDEX, kind: 'change' },
        ])
        assert.deepEqual(watcher.added, [[INDEX, SHARED], [OTHER_INDEX]])
        assert.deepEqual(watcher.unwatched, [[INDEX]])
    })

    test("with HMR off, the registered file's watcher event is applied", async () => {
        const { session, plugin, watcher } = await served(
            [plan([CONFIG, INDEX])],
            false
        )
        watcher.emit('change', INDEX)
        await plugin.ready()
        assert.deepEqual(session.applies, [
            [],
            [{ file: INDEX, kind: 'change' }],
        ])
    })

    test('a file that leaves the plan stays watched while Vite holds it as a module', async () => {
        const module = '/repo/shared/util.ts'
        const { watcher, hotUpdate } = await served(
            [plan([CONFIG, module, INDEX]), plan([CONFIG])],
            undefined,
            [module]
        )
        await hotUpdate(INDEX)
        assert.deepEqual(watcher.unwatched, [[INDEX]])
    })

    test('a context directory that leaves the plan stays watched, and so does a planned file in it', async () => {
        const theme = '/repo/shared/theme.css'
        const { watcher, hotUpdate } = await served([
            plan([CONFIG, theme, INDEX], ['/repo/shared', '/repo/app']),
            plan([CONFIG]),
        ])
        await hotUpdate(INDEX)
        assert.deepEqual(watcher.added, [[theme, INDEX, '/repo/shared']])
        assert.deepEqual(
            watcher.unwatched,
            [[INDEX]],
            'unwatching /repo/shared would ignore everything under it, theme.css too'
        )
    })

    test('an unchanged revision does not read the plan again', async () => {
        const { session, watcher, hotUpdate } = await served([
            plan([CONFIG, INDEX]),
        ])
        session.apply = async (changes) => {
            session.applies.push([...changes])
            return session.current!
        }
        await hotUpdate(INDEX)
        assert.deepEqual(watcher.added, [[INDEX]])
        assert.deepEqual(watcher.unwatched, [])
    })

    test('a failed apply follows the plan again: the index a missing package awaits is watched', async () => {
        const { session, watcher, hotUpdate, logged } = await served([
            plan([CONFIG, INDEX]),
        ])
        session.watchPlan = () => plan([CONFIG, INDEX, OTHER_INDEX])
        session.apply = async (changes) => {
            session.applies.push([...changes])
            throw new TxError(
                'TX1602',
                'the linked package @acme/other names dist/tx/app.txm, which does not exist'
            )
        }
        await hotUpdate(INDEX)
        assert.match(logged.join('\n'), /TX1602/u)
        assert.deepEqual(watcher.added, [[INDEX], [OTHER_INDEX]])
    })

    test('a planned file whose directory does not exist is watched through its first missing directory, never unwatched', () => {
        const watcher = new Watcher()
        const existing = new Set(['/', '/repo', ROOT, '/repo/kit'])
        const manifest = '/repo/kit/package.json'
        const watch = new PlanWatch(
            watcher,
            ROOT,
            path.posix,
            () => false,
            (directory) => existing.has(directory)
        )
        watch.follow(plan([CONFIG, INDEX, manifest]))
        watch.follow(plan([CONFIG]))
        assert.deepEqual(
            watcher.added,
            [[INDEX, manifest, '/repo/kit/dist']],
            'the watcher follows a missing file only by its name in /repo/kit: dist/ appearing there would go unseen'
        )
        assert.deepEqual(
            watcher.unwatched,
            [[manifest]],
            'unwatching /repo/kit/dist would ignore the index written into it'
        )
    })

    test('on Windows, the root and the plan are compared as the session spells them', () => {
        const watcher = new Watcher()
        const watch = new PlanWatch(
            watcher,
            'C:\\repo\\app',
            path.win32,
            () => false
        )
        watch.follow(
            plan(
                [
                    'C:\\repo\\app\\tx.config.ts',
                    'C:\\repo\\kit\\dist\\tx\\app.txm',
                ],
                ['C:\\repo\\app-two\\src']
            )
        )
        assert.deepEqual(watcher.added, [
            ['C:\\repo\\kit\\dist\\tx\\app.txm', 'C:\\repo\\app-two\\src'],
        ])
    })
})
