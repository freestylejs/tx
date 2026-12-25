/**
 * Live tier: the Vite plugin's private observer (`OBSERVER_KEY`, the repository playground) on both edges. One project
 * is served three times, with no observer, a recording observer and an observer that throws from every method, through
 * the same edits: a new class, a class under the wrong key (TX1203), the fix. The served CSS (imported, and linked:
 * `?direct`), a module's residual, the refusal and the `.tx/` types are byte-identical in the three runs. The recording
 * run hears each mutation once, the edits alone (TX's own `.tx/` writes begin none), with the session's own revision
 * (its entries' CSS and candidates, its stages), the refusal's error, and the types event of the last commit.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Edge, edgeProject, linkPackage } from '@tailwind-x/testkit'
import { createServer, defaultClientConditions, type ViteDevServer } from 'vite'
import { describe, test } from 'vitest'
import { tx, type TxViteOptions } from '../vite/index.ts'
import {
    type ObservedEnd,
    type ObservedStage,
    type ObservedStart,
    type ObservedTypes,
    OBSERVER_KEY,
    type TxViteObserver,
} from '../vite/observer.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const here = path.dirname(fileURLToPath(import.meta.url))
const RUNTIME = path.resolve(here, '../../../runtime')

const CARD = (padding: string, key = 'padding') =>
    `import { tx } from '@tailwind-x/core'\n\nconst s = tx.create({ card: { ${key}: '${padding}' } })\nexport const card = tx.className(s.card)\n`

const PROJECT = {
    'package.json': JSON.stringify({ name: 'app', type: 'module' }),
    'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } } }\n`,
    'src/app.css': '@import "tailwindcss";\n',
    'src/main.ts': `import './app.css'\nexport { card } from './card.js'\n`,
    'src/card.ts': CARD('p-6'),
}

/** What one run served at each step, and the `.tx/` files it left. */
interface Served {
    readonly steps: readonly {
        /** The entry CSS module as Vite serves it in dev (its JS wrapper). */
        readonly css: string
        /** The entry CSS tailwind-x's delivery plugin hands Vite (`load`). */
        readonly delivered: string
        /** The entry CSS a page's `<link>` gets in dev: Vite's `?direct` request, served as CSS text. */
        readonly linked: string
        readonly module: string
    }[]
    readonly refusal: string
    readonly types: Readonly<Record<string, string>>
}

/** What a plugin container's `load` resolves to. */
type Loaded = Awaited<
    ReturnType<
        ViteDevServer['environments']['client']['pluginContainer']['load']
    >
>

/** A plugin container's load result as text: the code it returns, or `''` when no plugin loads the id. */
function codeOf(loaded: Loaded): string {
    if (loaded === null || loaded === undefined) return ''
    return typeof loaded === 'string' ? loaded : loaded.code
}

/** Polls `read` every 100 ms until `done` holds, for at most 60 s. */
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean) {
    const deadline = Date.now() + 60_000
    for (;;) {
        const value = await read()
        if (done(value)) return value
        assert.ok(Date.now() < deadline, 'the edit reached the server')
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
}

/** Every file under `.tx/`, by relative path, once two reads 1 s apart agree. */
async function typesOf(root: string): Promise<Record<string, string>> {
    const read = () => {
        const files: Record<string, string> = {}
        const dir = path.join(root, '.tx')
        if (!fs.existsSync(dir)) return files
        for (const entry of fs.readdirSync(dir, {
            recursive: true,
            withFileTypes: true,
        }))
            if (entry.isFile()) {
                const file = path.join(entry.parentPath, entry.name)
                files[path.relative(dir, file)] = fs.readFileSync(file, 'utf8')
            }
        return files
    }
    let last = JSON.stringify(read())
    for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        const now = JSON.stringify(read())
        if (now === last && now !== '{}') return JSON.parse(now)
        last = now
    }
}

/** Serves `root` from its first files through the three edits, with `observer` under the private key. */
async function serve(
    root: string,
    options: TxViteOptions = {}
): Promise<Served> {
    fs.writeFileSync(path.join(root, 'src/card.ts'), CARD('p-6'))
    fs.rmSync(path.join(root, '.tx'), { recursive: true, force: true })
    const server: ViteDevServer = await createServer({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [tx(options)],
        resolve: {
            conditions: ['@tailwind-x/source', ...defaultClientConditions],
        },
        server: { middlewareMode: true, ws: false },
    })
    try {
        const cssEntry = path.join(root, 'src/app.css')
        const step = async () => ({
            css: (await server.transformRequest('/src/app.css'))!.code,
            delivered: codeOf(
                await server.environments.client.pluginContainer.load(cssEntry)
            ),
            linked: (await server.transformRequest('/src/app.css?direct'))!
                .code,
            module: (await server.transformRequest('/src/card.ts'))!.code,
        })
        const edit = (text: string) =>
            fs.writeFileSync(path.join(root, 'src/card.ts'), text)
        const first = await step()
        edit(CARD('p-8'))
        const second = await until(step, ({ css }) => css.includes('.p-8'))
        edit(CARD('p-4', 'color'))
        const refusal = await until(
            () =>
                server.transformRequest('/src/card.ts').then(
                    () => '',
                    (error: unknown) =>
                        error instanceof Error ? error.message : String(error)
                ),
            (message) => message !== ''
        )
        const refused = await step().catch(() => null)
        edit(CARD('p-10'))
        const fixed = await until(step, ({ css }) => css.includes('.p-10'))
        return {
            steps: [first, second, ...(refused ? [refused] : []), fixed],
            refusal: /TX\d{4}/u.exec(refusal)?.[0] ?? refusal,
            types: await typesOf(root),
        }
    } finally {
        await server.close()
    }
}

type Heard =
    | { readonly kind: 'start'; readonly event: ObservedStart }
    | { readonly kind: 'end'; readonly event: ObservedEnd }
    | { readonly kind: 'types'; readonly event: ObservedTypes }

/** Every event as it came, and every stage. */
class Recorder implements TxViteObserver {
    readonly heard: Heard[] = []
    readonly stages: ObservedStage[] = []

    start(event: ObservedStart) {
        this.heard.push({ kind: 'start', event })
    }

    stage(timing: ObservedStage) {
        this.stages.push(timing)
    }

    end(event: ObservedEnd) {
        this.heard.push({ kind: 'end', event })
    }

    types(event: ObservedTypes) {
        this.heard.push({ kind: 'types', event })
    }
}

const THROWING: TxViteObserver = {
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

/** `tx()`'s options with `observer` under the private key, as the playground passes them. */
const observing = (observer: TxViteObserver): TxViteOptions =>
    ({ [OBSERVER_KEY]: observer }) as TxViteOptions

for (const edge of EDGES)
    describe(`the Vite plugin's private observer, Tailwind ${edge}`, () => {
        test('no observer, a recording one and a throwing one serve the same bytes; the recording one hears each mutation', async () => {
            const root = edgeProject(edge, PROJECT)
            linkPackage(root, '@tailwind-x/runtime', RUNTIME)
            const plain = await serve(root)
            const recorder = new Recorder()
            const recorded = await serve(root, observing(recorder))
            const thrown = await serve(root, observing(THROWING))
            assert.equal(plain.refusal, 'TX1203')
            assert.ok(Object.keys(plain.types).length > 0, 'the .tx/ types')
            // A page that links the entry CSS gets what an import of it gets, at every step.
            for (const step of plain.steps)
                assert.equal(step.linked, step.delivered)
            assert.deepEqual(recorded, plain)
            assert.deepEqual(thrown, plain)

            const starts = recorder.heard.flatMap((heard) =>
                heard.kind === 'start' ? [heard.event] : []
            )
            const ends = recorder.heard.flatMap((heard) =>
                heard.kind === 'end' ? [heard.event] : []
            )
            assert.deepEqual(
                starts.map((event) => event.n),
                ends.map((_, index) => index + 1),
                'each mutation starts once and ends once, numbered from 1'
            )
            // The edits are the only mutations after the start: TX's own `.tx/` writes, idle until the types settle
            // included, begin none.
            assert.deepEqual(
                starts.map((event) => [event.phase, event.files]),
                starts.map((_, index) =>
                    index === 0
                        ? ['start', []]
                        : ['apply', [path.join(root, 'src/card.ts')]]
                )
            )
            const committed = ends.flatMap((event) =>
                event.status === 'committed' ? [event] : []
            )
            const failed = ends.flatMap((event) =>
                event.status === 'failed' ? [event] : []
            )
            assert.ok(committed.length >= 3 && failed.length >= 1)
            // A refused edit leaves in place the revision the latest commit before it made: the same copy.
            for (const [index, event] of ends.entries()) {
                if (event.status !== 'failed') continue
                assert.equal(event.failure.kind, 'diagnostics')
                if (event.failure.kind === 'diagnostics')
                    assert.equal(event.failure.diagnostics[0].code, 'TX1203')
                const before = ends
                    .slice(0, index)
                    .findLast((earlier) => earlier.status === 'committed')
                assert.ok(before?.status === 'committed')
                assert.equal(event.committed, before.revision)
            }
            const [entry] = committed[0]!.revision.entries
            assert.equal(entry!.cssEntry, path.join(root, 'src/app.css'))
            assert.equal(entry!.tailwind, edge)
            assert.ok(entry!.candidates.includes('p-6'))
            // The revision's CSS is what the plugin served for it.
            assert.equal(entry!.css, plain.steps[0]!.delivered)
            const last = committed.at(-1)!
            assert.equal(
                last.revision.entries[0]!.css,
                plain.steps.at(-1)!.delivered
            )
            assert.ok(last.revision.stages.length > 0)
            assert.ok(
                recorder.stages.length > 0,
                'the session stages reached the observer'
            )
            assert.ok(
                recorder.heard.some(
                    (heard) =>
                        heard.kind === 'types' && heard.event.n === last.n
                ),
                'the types of the last commit'
            )
        }, 600_000)
    })
