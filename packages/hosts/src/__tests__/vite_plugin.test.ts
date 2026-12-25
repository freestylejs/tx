import assert from 'node:assert/strict'
import type { TxFileId } from '@tailwind-x/session'
import { TxError } from '@tailwind-x/model'
import type { FileChange } from '@tailwind-x/session'
import { describe, test } from 'vitest'
import type {
    HostSession,
    HostSessionOptions,
    HostSessionRevision,
} from '../session_port.ts'
import { TxVitePlugin } from '../vite/vite_plugin.ts'

const ROOT = '/project'
const CSS = '/project/src/styles.css'
const A = '/project/src/a.ts'
const B = '/project/src/b.ts'

/** A session over an in-memory disk: each apply commits a revision of what the disk holds, or fails. */
class FakeSession implements HostSession {
    readonly root = ROOT
    readonly config = { file: '/project/tx.config.ts' }
    readonly generatedRoot = '/project/.tx'
    readonly disk = new Map<string, string>([
        [A, 'a1'],
        [B, 'b1'],
    ])
    current: HostSessionRevision | null = null
    rejected: HostSessionRevision | null = null
    applies: FileChange[][] = []
    failNext: TxError | null = null
    /** When set, an apply waits for it before it commits or fails. */
    hold: Promise<void> | null = null
    disposed = 0
    /** The revision each types render saw (one-shot or after a commit); a failure to report when set. */
    rendered: number[] = []
    failTypes: TxError | null = null
    #revision = 0

    async renderTypes() {
        this.rendered.push(this.#revision)
        if (this.failTypes) throw this.failTypes
    }

    /** The revision each warm-up after a commit followed. */
    warmed: number[] = []

    async afterCommit(work: { readonly warm: boolean }) {
        await this.renderTypes()
        if (work.warm) this.warmed.push(this.#revision)
    }

    async apply(changes: readonly FileChange[]) {
        this.applies.push([...changes])
        if (this.hold) await this.hold
        const built = this.#built()
        if (this.failNext) {
            const failure = this.failNext
            this.failNext = null
            this.rejected = built
            throw failure
        }
        this.#revision += 1
        this.rejected = null
        this.current = built
        return this.current
    }

    /** A revision of what the disk holds. */
    #built(): HostSessionRevision {
        const texts = new Map(this.disk)
        return {
            entries: new Map([
                [
                    'app',
                    {
                        spec: {
                            id: 'app',
                            css: CSS,
                            output: '/project/dist/app.css',
                        },
                        texts,
                        inputs: new Set([CSS, ...texts.keys()]),
                        links: new Map(),
                        candidates: [],
                        css: '',
                        tailwind: { version: '4.3.5' },
                        linked: { packages: [] },
                        diagnostics: [],
                        program: {
                            files: new Map(
                                [...texts].map(([file, text]) => [
                                    file,
                                    { edits: [text], runtime: [] },
                                ])
                            ),
                        },
                    },
                ],
            ]),
            diagnostics: [],
            stages: [],
            wallMs: 0,
        }
    }

    css(entry: string) {
        return `/* ${entry} css ${this.#revision} */`
    }

    configuredEntries() {
        return [{ id: 'app', css: CSS }]
    }

    watchPlan() {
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

    transform(file: string, code?: string) {
        const text = this.current?.entries.get('app')?.texts.get(file)
        if (text === undefined) return null
        assert.equal(code, text)
        return { code: `residual(${text})`, map: null }
    }

    async dispose() {
        this.disposed += 1
    }
}

function setup(
    command: 'serve' | 'build' = 'serve',
    opening: Promise<void> | null = null,
    replacement: FakeSession | null = null
) {
    const session = new FakeSession()
    const starts: HostSessionOptions[] = []
    const errors: string[] = []
    const plugins = new TxVitePlugin(
        { config: 'tx.config.ts' },
        async (options) => {
            starts.push(options)
            if (opening !== null) await opening
            return starts.length > 1 ? (replacement ?? session) : session
        }
    ).plugins()
    // The compiler's hooks and the delivery plugin's `load`, as one object.
    const hooks = Object.assign({}, ...plugins) as unknown as {
        configResolved(config: unknown): void
        load(this: unknown, id: string): Promise<{ code: string } | null>
        transform(
            this: unknown,
            code: string,
            id: string
        ): Promise<{ code: string } | null>
        hotUpdate(
            this: unknown,
            options: unknown
        ): Promise<unknown[] | undefined>
        closeBundle(this: unknown): Promise<void>
        buildStart(this: unknown): Promise<void>
        generateBundle(this: unknown): Promise<void>
    }
    hooks.configResolved({
        root: ROOT,
        command,
        logger: { error: (message: string) => errors.push(message) },
    })
    /** Modules a fake environment graph holds, one per file. */
    const nodes = new Map<string, { file: string }>()
    const node = (file: string) => {
        if (!nodes.has(file)) nodes.set(file, { file })
        return nodes.get(file)!
    }
    const environment = {
        moduleGraph: { getModulesByFile: (file: string) => [node(file)] },
    }
    const hot = (
        file: string,
        timestamp: number,
        type = 'update',
        on: object = environment
    ) =>
        hooks.hotUpdate.call(on, {
            file,
            timestamp,
            type,
            modules: [node(file)],
        }) as Promise<{ file: string }[] | undefined>
    /** Another environment of the same graph (a restarted server's, or SSR). */
    const another = () => ({ environment: { ...environment } })
    return {
        session,
        starts,
        errors,
        hooks,
        hot: (file: string, timestamp: number, type = 'update') =>
            hot(file, timestamp, type, { environment }),
        hotIn: (on: object, file: string, timestamp: number) =>
            hot(file, timestamp, 'update', on),
        context: { environment },
        another,
    }
}

/** `failure()` as Vite presents it: the diagnostic's line as the message, where it is in the frame. */
function presented(error: unknown): true {
    const { message, frame } = error as { message: string; frame?: string }
    assert.equal(message, 'TX1201: "bg-nope" is not a utility')
    assert.match(frame ?? '', /^ {2}at src\/a\.ts:2:7$/mu)
    return true
}

const failure = () =>
    new TxError('TX1201', '"bg-nope" is not a utility', {
        location: { file: A, line: 2, column: 7 },
    })

describe('Vite host (session reference §14 Live)', () => {
    test('buildStart starts one session at the Vite root with the config option and commits once', async () => {
        const { hooks, session, starts } = setup()
        await hooks.buildStart()
        await hooks.buildStart()
        assert.deepEqual(starts, [
            { root: ROOT, configFile: '/project/tx.config.ts' },
        ])
        assert.deepEqual(session.applies, [[]])
    })

    test("the entry's CSS file is served from the committed revision; other CSS and query requests are Vite's", async () => {
        const { hooks } = setup()
        assert.deepEqual(await hooks.load(CSS), {
            code: '/* app css 1 */',
            map: null,
        })
        assert.equal(await hooks.load('/project/src/other.css'), null)
        assert.equal(await hooks.load(`${CSS}?inline`), null)
        assert.equal(await hooks.load(A), null)
    })

    test('an entry module becomes its residual; other modules and query requests pass through', async () => {
        const { hooks } = setup()
        assert.deepEqual(await hooks.transform('a1', A), {
            code: 'residual(a1)',
            map: null,
        })
        assert.equal(await hooks.transform('x', '/project/src/other.ts'), null)
        assert.equal(await hooks.transform('a1', `${A}?raw`), null)
        assert.equal(await hooks.transform('a1', '\0virtual.ts'), null)
    })

    test('bytes newer than the committed revision are applied before the transform', async () => {
        const { hooks, session } = setup()
        await hooks.buildStart()
        session.disk.set(A, 'a2')
        assert.deepEqual(await hooks.transform('a2', A), {
            code: 'residual(a2)',
            map: null,
        })
        assert.deepEqual(session.applies.at(-1), [{ file: A, kind: 'change' }])
    })

    test('a file event applies once for every environment and returns its modules, changed residuals and the CSS', async () => {
        const { hooks, session, hot } = setup()
        await hooks.buildStart()
        session.disk.set(A, 'a2')
        const [client, ssr] = await Promise.all([hot(A, 10), hot(A, 10)])
        assert.equal(session.applies.length, 2)
        assert.deepEqual(session.applies[1], [{ file: A, kind: 'change' }])
        for (const modules of [client, ssr])
            assert.deepEqual(
                modules!.map((module) => module.file).sort(),
                [A, CSS].sort()
            )
        assert.equal(await hot('/project/readme.md', 11), undefined)
        await hot('/project/src/c.ts', 12, 'create')
        assert.deepEqual(session.applies.at(-1), [
            { file: '/project/src/c.ts', kind: 'add' },
        ])
    })

    test('in dev a failed revision is logged with its diagnostics, updates nothing and keeps serving the last one', async () => {
        const { hooks, session, hot, errors } = setup()
        await hooks.buildStart()
        session.failNext = failure()
        assert.deepEqual(await hot(A, 20), [])
        assert.match(
            errors.join('\n'),
            /\[tailwind-x\] TX1201: "bg-nope" is not a utility\n {2}at src\/a\.ts:2:7/u
        )
        assert.deepEqual(await hooks.load(CSS), {
            code: '/* app css 1 */',
            map: null,
        })
    })

    test('in dev a module whose new bytes fail shows the failure, not a bytes mismatch', async () => {
        const { hooks, session } = setup()
        await hooks.buildStart()
        session.disk.set(A, 'a2')
        session.failNext = failure()
        await assert.rejects(hooks.transform('a2', A), (error: unknown) =>
            presented(error)
        )
    })

    test('in dev a failed first revision fails its modules and CSS with the failure; the next valid edit serves', async () => {
        const { hooks, session, hot } = setup()
        session.failNext = failure()
        await hooks.buildStart()
        assert.equal(session.current, null)
        await assert.rejects(hooks.transform('a1', A), presented)
        await assert.rejects(hooks.load(CSS), presented)
        assert.equal(session.applies.length, 1, 'the kept failure is served')
        assert.equal(await hooks.transform('c1', '/project/src/c.ts'), null)
        session.disk.set(A, 'a2')
        await hot(A, 10)
        assert.deepEqual(await hooks.transform('a2', A), {
            code: 'residual(a2)',
            map: null,
        })
    })

    test('vite build fails with the diagnostics of a failed first revision', async () => {
        const { hooks, session } = setup('build')
        session.failNext = failure()
        await assert.rejects(hooks.buildStart(), (error: unknown) => {
            presented(error)
            assert.equal((error as { id?: string }).id, A)
            return true
        })
    })

    test('in dev each committed revision renders its types after the apply; a failed one renders none', async () => {
        const { hooks, session, hot, errors } = setup()
        await hooks.buildStart()
        session.disk.set(A, 'a2')
        await hot(A, 30)
        session.failNext = failure()
        await hot(A, 31)
        assert.deepEqual(session.rendered, [1, 2])
        assert.deepEqual(session.warmed, [1, 2], 'warmed after each commit')
        session.failTypes = new TxError(
            'TX0004',
            'typegen.output is not a directory'
        )
        await hot(A, 32)
        await new Promise((resolve) => setImmediate(resolve))
        assert.match(errors.join('\n'), /TX0004/u)
    })

    test('vite build renders the types of its first revision while it bundles, and writes the bundle after them', async () => {
        const { hooks, session } = setup('build')
        let release!: () => void
        const held = new Promise<void>((resolve) => {
            release = resolve
        })
        const render = session.renderTypes.bind(session)
        session.renderTypes = async () => {
            await render()
            await held
        }
        await hooks.buildStart()
        assert.deepEqual(session.rendered, [1], 'started by buildStart')
        let written = false
        const bundle = hooks.generateBundle().then(() => {
            written = true
        })
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(written, false, 'the bundle waits for the types')
        release()
        await bundle
        assert.equal(written, true)
        assert.deepEqual(session.warmed, [], 'a one-shot build never warms')
    })

    test('a one-shot types failure fails generateBundle, so nothing is written', async () => {
        const { hooks, session } = setup('build')
        session.failTypes = new TxError(
            'TX0004',
            'typegen.output is not a directory'
        )
        await hooks.buildStart()
        await assert.rejects(hooks.generateBundle(), /typegen\.output/u)
    })

    test('a hook of an environment Vite closed starts no session; its buildStart opens it again', async () => {
        const { hooks, session, starts, hotIn, context } = setup()
        await hooks.buildStart.call(context)
        await hooks.closeBundle.call(context)
        assert.equal(session.disposed, 1)
        // A watcher event, a module request and a CSS request after the close: nothing starts, nothing is applied.
        session.disk.set(A, 'a2')
        assert.equal(await hotIn(context, A, 40), undefined)
        assert.equal(await hooks.transform.call(context, 'a2', A), null)
        await assert.rejects(
            hooks.load.call(context, CSS),
            (error: unknown) =>
                error instanceof TxError && error.diagnostic.code === 'TX0001'
        )
        assert.equal(starts.length, 1)
        assert.equal(session.applies.length, 1)
        // A watch rebuild starts the environment again, with a new session.
        await hooks.buildStart.call(context)
        assert.equal(starts.length, 2)
        assert.deepEqual(await hooks.transform.call(context, 'a2', A), {
            code: 'residual(a2)',
            map: null,
        })
    })

    test('a restarted server starts before the old one closes: its own environments keep a session', async () => {
        const { hooks, session, starts, hotIn, context, another } = setup()
        await hooks.buildStart.call(context)
        // Vite in middleware mode: the new server's buildStart runs before the old server's close.
        const restarted = another()
        await hooks.buildStart.call(restarted)
        await hooks.closeBundle.call(context)
        assert.equal(session.disposed, 1)
        session.disk.set(A, 'a2')
        const modules = await hotIn(restarted, A, 50)
        assert.equal(starts.length, 2)
        assert.deepEqual(
            modules!.map((module) => module.file).sort(),
            [A, CSS].sort()
        )
        await hooks.closeBundle.call(restarted)
        assert.equal(session.disposed, 2)
        assert.equal(await hotIn(restarted, A, 51), undefined)
        assert.equal(starts.length, 2)
    })

    test("a closed session's failures in flight are not reported: they follow from the close", async () => {
        const { hooks, session, errors, hot, context } = setup()
        await hooks.buildStart.call(context)
        let release!: () => void
        session.hold = new Promise((resolve) => {
            release = resolve
        })
        session.failNext = new TxError(
            'TX0001',
            'the session has been disposed'
        )
        session.disk.set(A, 'a2')
        const pending = hot(A, 60)
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(
            session.applies.length,
            2,
            'the update reached apply before close'
        )
        await hooks.closeBundle.call(context)
        release()
        assert.deepEqual(await pending, [])
        assert.deepEqual(errors, [])
    })

    test('a transform in flight when Vite closes its session serves nothing and throws nothing', async () => {
        const { hooks, session, errors, context } = setup()
        await hooks.buildStart.call(context)
        let release!: () => void
        session.hold = new Promise((resolve) => {
            release = resolve
        })
        session.failNext = new TxError(
            'TX0001',
            'the session has been disposed'
        )
        session.disk.set(A, 'a2')
        const served = hooks.transform.call(context, 'a2', A)
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(
            session.applies.length,
            2,
            'the transform reached apply before close'
        )
        await hooks.closeBundle.call(context)
        release()
        assert.equal(await served, null)
        assert.deepEqual(errors, [])
    })

    test.each(['serve', 'build'] as const)(
        'closing while the session opens starts no apply or background work in %s',
        async (command) => {
            let opened!: () => void
            const opening = new Promise<void>((resolve) => {
                opened = resolve
            })
            const { hooks, session, errors, context } = setup(command, opening)
            const starting = hooks.buildStart.call(context)
            const closing = hooks.closeBundle.call(context)
            opened()
            await Promise.all([starting, closing])
            assert.equal(session.disposed, 1)
            assert.deepEqual(session.applies, [])
            assert.deepEqual(session.rendered, [])
            assert.deepEqual(session.warmed, [])
            assert.deepEqual(errors, [])
        }
    )

    test('hooks waiting for the first successful apply serve nothing after close', async () => {
        const { hooks, session, errors, context, hotIn } = setup()
        let release!: () => void
        session.hold = new Promise((resolve) => {
            release = resolve
        })
        const starting = hooks.buildStart.call(context)
        await new Promise((resolve) => setImmediate(resolve))
        assert.deepEqual(session.applies, [[]])
        const transformed = hooks.transform.call(context, 'a1', A)
        const updated = hotIn(context, A, 70)
        await hooks.closeBundle.call(context)
        release()
        await starting
        assert.equal(await transformed, null)
        assert.equal(await updated, undefined)
        assert.deepEqual(session.applies, [[]])
        assert.deepEqual(session.rendered, [])
        assert.deepEqual(session.warmed, [])
        assert.deepEqual(errors, [])
    })

    test('a CSS load waiting for the first apply refuses an environment closed meanwhile', async () => {
        const { hooks, session, context } = setup()
        let release!: () => void
        session.hold = new Promise((resolve) => {
            release = resolve
        })
        const starting = hooks.buildStart.call(context)
        await new Promise((resolve) => setImmediate(resolve))
        const loaded = hooks.load.call(context, CSS)
        await hooks.closeBundle.call(context)
        release()
        await assert.rejects(
            loaded,
            (error: unknown) =>
                error instanceof TxError && error.diagnostic.code === 'TX0001'
        )
        await starting
    })

    test('a successful apply finishing after close schedules no background work or HMR', async () => {
        const { hooks, session, errors, hotIn, context } = setup()
        await hooks.buildStart.call(context)
        let release!: () => void
        session.hold = new Promise((resolve) => {
            release = resolve
        })
        session.disk.set(A, 'a2')
        const updated = hotIn(context, A, 80)
        await new Promise((resolve) => setImmediate(resolve))
        await hooks.closeBundle.call(context)
        release()
        assert.deepEqual(await updated, [])
        assert.deepEqual(session.rendered, [1])
        assert.deepEqual(session.warmed, [1])
        assert.deepEqual(errors, [])
    })

    test('an old successful apply cannot clear a restarted session failure', async () => {
        const next = new FakeSession()
        const { hooks, session, context, another } = setup('build', null, next)
        let release!: () => void
        session.hold = new Promise((resolve) => {
            release = resolve
        })
        const starting = hooks.buildStart.call(context)
        await new Promise((resolve) => setImmediate(resolve))
        await hooks.closeBundle.call(context)
        const restarted = another()
        next.failNext = failure()
        await assert.rejects(hooks.buildStart.call(restarted), presented)
        release()
        await starting
        await assert.rejects(hooks.buildStart.call(restarted), presented)
        assert.deepEqual(session.rendered, [])
        assert.deepEqual(next.rendered, [])
    })

    test('closeBundle disposes the session; the next build starts a new one', async () => {
        const { hooks, session, starts } = setup()
        await hooks.buildStart()
        await hooks.closeBundle()
        assert.equal(session.disposed, 1)
        await hooks.buildStart()
        assert.equal(starts.length, 2)
    })
})
