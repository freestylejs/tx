// The acceptance's tools: a runner that records each check, a headless
// session with a message log and waiting helpers, and `tx build` / `tx prepare`
// of the same files in a separate project on the same install.
import assert from 'node:assert/strict'
import {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Cell } from '../server/cells.ts'
import { diagnosticsOf } from '../src/lib/store.ts'
import { applicationEnv, runAsync } from '../server/process.ts'
import { ProjectSession, writeProject } from '../server/session.ts'
import type {
    FileMap,
    RevisionInfo,
    ServerMessage,
} from '../shared/protocol.ts'

export const WAIT_MS = 240_000
export const log = (line: string) => process.stdout.write(`${line}\n`)

/** Runs named checks, prints each result and remembers the failures. */
export class CheckRunner {
    readonly failures: string[] = []
    readonly #only: readonly string[] | null

    constructor(args: readonly string[]) {
        const only = args.find((arg) => arg.startsWith('--only='))
        this.#only = only ? only.slice(7).split(',') : null
    }

    /** Whether the check group `name` (`A1`, `A3`, `Q`, `L`, `A4`, `A5`) was asked for. */
    wants(name: string): boolean {
        return this.#only === null || this.#only.includes(name)
    }

    /** The value of `--name=value`, when given. */
    static option(args: readonly string[], name: string): string | undefined {
        return args
            .find((arg) => arg.startsWith(`--${name}=`))
            ?.slice(name.length + 3)
    }

    async check(name: string, task: () => Promise<void>): Promise<void> {
        const started = Date.now()
        try {
            await task()
            log(`  ok   ${name} (${Date.now() - started}ms)`)
        } catch (error) {
            this.failures.push(name)
            log(
                `  FAIL ${name}\n${(error instanceof Error ? (error.stack ?? error.message) : String(error)).slice(0, 3000)}`
            )
        }
    }

    finish(): never {
        if (this.failures.length > 0) {
            log(
                `PLAYGROUND ACCEPTANCE FAIL (${this.failures.length}): ${this.failures.join('; ')}`
            )
            process.exit(1)
        }
        log('PLAYGROUND ACCEPTANCE PASS')
        process.exit(0)
    }
}

type Message<T extends ServerMessage['type']> = Extract<
    ServerMessage,
    { type: T }
>

/** A headless session with a message log and waiting helpers. */
export class LiveSession {
    readonly messages: ServerMessage[] = []
    readonly #waiters = new Set<() => void>()
    #opened: ProjectSession | null = null

    static async open(cell: Cell, files: FileMap): Promise<LiveSession> {
        const live = new LiveSession()
        live.#opened = await ProjectSession.open({
            cell,
            files,
            uiOrigin: 'http://127.0.0.1:1',
            send: (message) => {
                live.messages.push(message)
                for (const wake of live.#waiters) wake()
            },
        })
        return live
    }

    get #session(): ProjectSession {
        if (this.#opened === null) throw new Error('the session is not open')
        return this.#opened
    }

    get root(): string {
        return this.#session.root
    }

    patch(file: string, content: string): void {
        this.#session.request({
            type: 'files.patch',
            changes: [{ file, content }],
        })
    }

    close(): Promise<void> {
        return this.#session.close()
    }

    of<T extends ServerMessage['type']>(type: T): Message<T>[] {
        return this.messages.filter(
            (message): message is Message<T> => message.type === type
        )
    }

    /** Waits until `find` returns something; a session error or the deadline ends the wait. */
    async until<T>(find: () => T | undefined, what: string): Promise<T> {
        const deadline = Date.now() + WAIT_MS
        for (;;) {
            const found = find()
            if (found !== undefined) return found
            const errors = this.of('session.error')
            if (errors.length > 0)
                throw new Error(
                    `session error while waiting for ${what}: ${JSON.stringify(errors)}`
                )
            if (Date.now() > deadline)
                throw new Error(
                    `timed out waiting for ${what}; recent ${JSON.stringify(this.#recent())}`
                )
            await new Promise<void>((resolve) => {
                const wake = () => {
                    this.#waiters.delete(wake)
                    resolve()
                }
                this.#waiters.add(wake)
                setTimeout(wake, 250)
            })
        }
    }

    #recent(): readonly object[] {
        return this.messages
            .flatMap((message): readonly object[] =>
                message.type === 'revision'
                    ? [
                          {
                              n: message.revision.n,
                              status: message.revision.status,
                              files: message.revision.files,
                              diagnostics: diagnosticsOf(message.revision).map(
                                  (diagnostic) => diagnostic.message
                              ),
                          },
                      ]
                    : message.type === 'revision.start'
                      ? [{ start: message.n, files: message.files }]
                      : []
            )
            .slice(-8)
    }

    revisions(): RevisionInfo[] {
        return this.of('revision').map((message) => message.revision)
    }

    latestN(): number {
        return this.revisions().at(-1)?.n ?? 0
    }

    /** The first revision after `after` (with `status`, when given). */
    nextRevision(
        after: number,
        status?: RevisionInfo['status']
    ): Promise<RevisionInfo> {
        return this.until(
            () =>
                this.revisions().find(
                    (revision) =>
                        revision.n > after &&
                        (!status || revision.status === status)
                ),
            `a revision after #${after}`
        )
    }

    ready(): Promise<Message<'session.ready'>> {
        return this.until(() => this.of('session.ready')[0], 'session.ready')
    }

    async css(entryId: string): Promise<Message<'css'>> {
        const before = this.messages.length
        this.#session.request({ type: 'css.get', entryId })
        return this.until(
            () =>
                this.messages
                    .slice(before)
                    .find(
                        (message): message is Message<'css'> =>
                            message.type === 'css'
                    ),
            'css'
        )
    }

    async module(file: string): Promise<Message<'module'>> {
        const before = this.messages.length
        this.#session.request({ type: 'module.get', file })
        return this.until(
            () =>
                this.messages
                    .slice(before)
                    .find(
                        (message): message is Message<'module'> =>
                            message.type === 'module' && message.file === file
                    ),
            `module ${file}`
        )
    }

    /** The `.tx/` tree of the last `types` message. */
    types(): FileMap {
        return this.of('types').at(-1)?.files ?? {}
    }
}

/** What `tx prepare` and `tx build` wrote in a separate project on the same install. */
export interface ProjectBuild {
    readonly css: string
    /** The `.tx/` tree `tx prepare` wrote. */
    readonly prepared: Record<string, string>
    /** The `.tx/` tree after `tx build` (the same bytes: one build writes the CSS and the types). */
    readonly built: Record<string, string>
}

function readTree(root: string, relative: string): Record<string, string> {
    const files: Record<string, string> = {}
    const walk = (directory: string) => {
        for (const entry of readdirSync(path.join(root, directory), {
            withFileTypes: true,
        })) {
            const next = `${directory}/${entry.name}`
            if (entry.isDirectory()) {
                if (entry.name !== '.internal') walk(next)
            } else files[next] = readFileSync(path.join(root, next), 'utf8')
        }
    }
    walk(relative)
    return files
}

/** Builds `files` with the cell's own `tx` in a project of its own, then removes the project. */
export async function buildSeparately(
    cell: Cell,
    files: FileMap
): Promise<ProjectBuild> {
    const root = mkdtempSync(path.join(os.tmpdir(), 'tx-playground-build-'))
    try {
        mkdirSync(root, { recursive: true })
        writeProject(root, cell, files)
        const tx = path.join(root, 'node_modules/.bin/tx')
        const run = async (command: string) => {
            const result = await runAsync(tx, [command], root, applicationEnv())
            assert.equal(
                result.code,
                0,
                `tx ${command} failed:\n${result.output}`
            )
        }
        await run('prepare')
        const prepared = readTree(root, '.tx')
        await run('build')
        return {
            css: readFileSync(path.join(root, 'tx-build/styles.css'), 'utf8'),
            prepared,
            built: readTree(root, '.tx'),
        }
    } finally {
        rmSync(root, { recursive: true, force: true })
    }
}
