// The engine checks of the acceptance (app/playground/README.md,
// "Acceptance"): A1 engine identity, A3 transactions, Q quiet, L lifetime.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Cell } from '../server/cells.ts'
import { applicationEnv } from '../server/process.ts'
import { writeProject } from '../server/session.ts'
import { readServerMessage } from '../shared/protocol_read.ts'
import { Reader } from '../shared/reader.ts'
import {
    API_EVIDENCE,
    fileOf,
    TEMPLATES,
    templateById,
} from '../shared/templates/index.ts'
import { diagnosticsOf } from '../src/lib/store.ts'
import { launchChromium } from './chromium.ts'
import { buildSeparately, type CheckRunner, LiveSession } from './harness.ts'
import { assertProbes } from './probes.ts'

export interface EngineChecksContext {
    readonly runner: CheckRunner
    /** The cells of the floor and the newest tested release, by version. */
    readonly cells: ReadonlyMap<string, Cell>
    readonly floor: string
    readonly newest: string
    /** The templates A1 covers, by id (all but Diagnostics unless narrowed). */
    readonly only: readonly string[] | null
}

const WORKER = fileURLToPath(new URL('../server/worker.ts', import.meta.url))

/** What the acceptance asserts about a template's own definition, before any session starts. */
export function assertTemplateDefinitions(): void {
    for (const template of TEMPLATES) {
        const sources = Object.values(template.files).join('\n')
        for (const api of template.apis) {
            const evidence = API_EVIDENCE[api]
            assert.ok(evidence, `${template.id}: no evidence for API ${api}`)
            assert.match(
                sources,
                evidence,
                `${template.id}: lists ${api}, which its files do not use`
            )
        }
        assert.ok(
            template.open in template.files,
            `${template.id} opens ${template.open}, which it lacks`
        )
    }
}

export class EngineChecks {
    readonly #context: EngineChecksContext

    constructor(context: EngineChecksContext) {
        this.#context = context
    }

    #cell(version: string): Cell {
        const cell = this.#context.cells.get(version)
        if (cell === undefined) throw new Error(`no cell for ${version}`)
        return cell
    }

    async run(): Promise<void> {
        const { runner } = this.#context
        if (runner.wants('A0'))
            await runner.check('A0 template definitions', async () =>
                assertTemplateDefinitions()
            )
        if (runner.wants('A1')) await this.#identity()
        if (runner.wants('A3')) await this.#transactions()
        if (runner.wants('Q')) await this.#quiet()
        if (runner.wants('L')) await this.#lifetime()
    }

    /** A1: the committed CSS is what Vite delivers and what `tx build` writes; the types are `tx prepare`'s; the probes hold. */
    async #identity(): Promise<void> {
        const { runner, floor, newest, only } = this.#context
        const browser = await launchChromium()
        try {
            for (const version of [floor, newest]) {
                const cell = this.#cell(version)
                for (const template of TEMPLATES.filter(
                    (candidate) =>
                        candidate.id !== 'boundary' &&
                        (only === null || only.includes(candidate.id))
                )) {
                    await runner.check(
                        `A1 ${template.id} tailwindcss ${version}`,
                        async () => {
                            const live = await LiveSession.open(
                                cell,
                                template.files
                            )
                            try {
                                const first = await live.nextRevision(0)
                                assert.equal(
                                    first.status,
                                    'committed',
                                    JSON.stringify(diagnosticsOf(first))
                                )
                                assert.deepEqual(
                                    diagnosticsOf(first),
                                    [],
                                    'the first revision carries diagnostics'
                                )
                                const ready = await live.ready()
                                assert.equal(
                                    ready.installed.tailwindcss,
                                    version
                                )
                                const served = await live.css('app')
                                assert.equal(
                                    served.delivered,
                                    served.committed,
                                    "the dev server's bytes for the entry stylesheet (?direct) differ from the observer's committed CSS"
                                )
                                assert.equal(
                                    served.served,
                                    served.committed,
                                    "the CSS in the stylesheet module the dev server serves differs from the observer's committed CSS"
                                )
                                const built = await buildSeparately(
                                    cell,
                                    template.files
                                )
                                assert.equal(
                                    built.css,
                                    served.committed,
                                    'tx build writes CSS that differs from the committed revision'
                                )
                                const types = await live.until(
                                    () => live.of('types').at(-1)?.files,
                                    'the .tx declarations'
                                )
                                assert.ok(
                                    Object.keys(types).length > 0,
                                    'no generated declarations'
                                )
                                assert.deepEqual(
                                    Object.keys(types).sort(),
                                    Object.keys(built.prepared).sort(),
                                    'the .tx files differ from tx prepare'
                                )
                                for (const [file, content] of Object.entries(
                                    types
                                ))
                                    assert.equal(
                                        built.prepared[file],
                                        content,
                                        `${file} differs from tx prepare`
                                    )
                                await assertProbes(
                                    browser,
                                    ready.previewUrl,
                                    template
                                )
                            } finally {
                                await live.close()
                            }
                        }
                    )
                }
            }
        } finally {
            await browser.close()
        }
    }

    async #transactions(): Promise<void> {
        const { runner, newest } = this.#context
        const cell = this.#cell(newest)
        await runner.check(
            'A3 a rejected first build names its source and recovers',
            async () => {
                const boundary = templateById('boundary')
                const live = await LiveSession.open(cell, boundary.files)
                try {
                    const failed = await live.nextRevision(0)
                    assert.equal(failed.status, 'failed')
                    assert.equal(diagnosticsOf(failed)[0]?.code, 'TX1203')
                    assert.equal(
                        diagnosticsOf(failed)[0]?.location?.file,
                        'src/App.tsx'
                    )
                    const ready = await live.ready()
                    // No revision is committed, so a module the session compiles
                    // fails its request with the diagnostic instead of being served
                    // as written.
                    const before = await fetch(`${ready.previewUrl}src/App.tsx`)
                    assert.ok(
                        before.status >= 400,
                        `the rejected module was served (HTTP ${before.status})`
                    )
                    live.patch(
                        'src/App.tsx',
                        fileOf(boundary, 'src/App.tsx').replace(
                            "color: 'bg-red-600'",
                            "color: 'text-red-600'"
                        )
                    )
                    const recovered = await live.nextRevision(failed.n)
                    assert.equal(
                        recovered.status,
                        'committed',
                        JSON.stringify(diagnosticsOf(recovered))
                    )
                    const after = await fetch(`${ready.previewUrl}src/App.tsx`)
                    assert.equal(after.status, 200)
                    assert.doesNotMatch(
                        await after.text(),
                        /tx\.create\(/u,
                        'the recovered module still has its authoring call'
                    )
                } finally {
                    await live.close()
                }
            }
        )
        await runner.check(
            'A3 a rejected edit keeps the committed CSS; the next edit recovers',
            async () => {
                const hello = templateById('hello')
                const live = await LiveSession.open(cell, hello.files)
                try {
                    await live.nextRevision(0, 'committed')
                    await live.ready()
                    const before = await live.css('app')
                    const source = fileOf(hello, 'src/App.tsx')
                    live.patch(
                        'src/App.tsx',
                        source.replace(
                            "padding: 'p-6'",
                            "padding: 'bg-red-500'"
                        )
                    )
                    const failed = await live.nextRevision(
                        live.latestN(),
                        'failed'
                    )
                    assert.equal(
                        diagnosticsOf(failed)[0]?.location?.file,
                        'src/App.tsx'
                    )
                    const during = await live.css('app')
                    assert.equal(
                        during.committed,
                        before.committed,
                        'a failed revision changed the committed CSS'
                    )
                    assert.equal(
                        during.delivered,
                        before.delivered,
                        'a failed revision changed the delivered CSS'
                    )
                    assert.equal(
                        during.served,
                        before.served,
                        'a failed revision changed the served stylesheet module'
                    )
                    live.patch(
                        'src/App.tsx',
                        source.replace("padding: 'p-6'", "padding: 'p-12'")
                    )
                    const recovered = await live.nextRevision(
                        failed.n,
                        'committed'
                    )
                    const project = live
                        .of('revision')
                        .find(
                            (message) => message.revision.n === recovered.n
                        )?.project
                    assert.ok(
                        project?.entries.some((entry) =>
                            entry.delta?.additions.includes('p-12')
                        ),
                        'the recovered revision does not list p-12 as added'
                    )
                    const after = await live.css('app')
                    assert.match(after.committed, /\.p-12/u)
                } finally {
                    await live.close()
                }
            }
        )
    }

    async #quiet(): Promise<void> {
        const { runner, newest } = this.#context
        await runner.check(
            'Q an idle session produces no revisions',
            async () => {
                const live = await LiveSession.open(
                    this.#cell(newest),
                    templateById('hello').files
                )
                try {
                    await live.nextRevision(0, 'committed')
                    await live.ready()
                    await new Promise((resolve) => setTimeout(resolve, 1500))
                    const settled = live.of('revision.start').length
                    // TX's own cache writes after the first build are not edits.
                    assert.equal(
                        settled,
                        1,
                        `${settled - 1} revisions after the first`
                    )
                    await new Promise((resolve) => setTimeout(resolve, 3000))
                    const later = live.of('revision.start').length
                    assert.equal(
                        later,
                        settled,
                        `${later - settled} revisions started while idle`
                    )
                } finally {
                    await live.close()
                }
            }
        )
    }

    /** L: a session worker exits when its broker's IPC link closes, at fork and while it starts. */
    async #lifetime(): Promise<void> {
        const { runner, newest } = this.#context
        const cell = this.#cell(newest)
        for (const moment of ['at fork', 'at its first message'] as const) {
            await runner.check(
                `L a session worker exits when its broker disconnects ${moment}`,
                async () => {
                    const root = mkdtempSync(
                        path.join(os.tmpdir(), 'tx-playground-lifetime-')
                    )
                    mkdirSync(root, { recursive: true })
                    writeProject(root, cell, templateById('hello').files)
                    const child = fork(
                        WORKER,
                        [root, cell.directory, '0', 'http://127.0.0.1:1'],
                        {
                            cwd: root,
                            env: applicationEnv({ NODE_ENV: 'development' }),
                            stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
                        }
                    )
                    const exited = new Promise<number | null>((resolve) =>
                        child.once('exit', (code) => resolve(code))
                    )
                    const seen: string[] = []
                    try {
                        if (moment === 'at fork') child.disconnect()
                        else
                            await new Promise<void>((resolve) =>
                                child.once('message', (raw: unknown) => {
                                    seen.push(
                                        readServerMessage(
                                            Reader.of(raw, 'worker')
                                        ).type
                                    )
                                    child.disconnect()
                                    resolve()
                                })
                            )
                        assert.ok(
                            !seen.includes('session.ready'),
                            'the worker was ready before the disconnect'
                        )
                        const code = await Promise.race([
                            exited,
                            new Promise<'running'>((resolve) =>
                                setTimeout(() => resolve('running'), 30_000)
                            ),
                        ])
                        assert.equal(code, 0, 'the worker outlived its broker')
                    } finally {
                        if (child.exitCode === null) child.kill('SIGKILL')
                        rmSync(root, { recursive: true, force: true })
                    }
                }
            )
        }
    }
}
