/**
 * The process and time ports of the host client, with their Node implementations. Tests inject fakes.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { type Envelope, sha256 } from '@tailwind-x/model'
import type { HostExitDetail } from './errors.ts'

/** A running host child. */
export interface HostProcess {
    readonly pid: number | undefined
    /** Sends a request envelope. */
    send(message: Envelope): void
    /** Every message the child sends, unvalidated: the client validates it. */
    onMessage(listener: (message: unknown) => void): void
    /** Called once, when the process has ended or could not start. */
    onExit(listener: (detail: HostExitDetail) => void): void
    /** SIGKILL; never waits. */
    kill(): void
}

export interface HostSpawner {
    spawn(): HostProcess
}

export interface HostClock {
    now(): number
    /** Runs `callback` after `ms`; the returned function cancels it. */
    schedule(ms: number, callback: () => void): () => void
}

export const systemClock: HostClock = {
    now: () => performance.now(),
    schedule(ms, callback) {
        const timer = setTimeout(callback, ms)
        return () => clearTimeout(timer)
    },
}

/** The export condition under which workspace packages resolve to their TypeScript sources. */
const SOURCE_CONDITION = '@tailwind-x/source'

/** How much of the host's output a failure quotes. */
const OUTPUT_TAIL = 4_000

/**
 * Flags the host never inherits: bootstrap code (`--require`, `--import`, loaders), a second inspector, and entries of
 * their own (`--eval`, `--test`, `--watch`), and stdin/eval format (`--input-type`). Every other flag of the session passes, so Node applies it as it does in
 * the session.
 */
const WITHHELD_FLAGS = new Set([
    '--require',
    '-r',
    '--import',
    '--loader',
    '--experimental-loader',
    '--eval',
    '-e',
    '--print',
    '--input-type',
    '-p',
    '--debug-port',
])
const WITHHELD_PREFIXES = [
    '--inspect',
    '--test',
    '--experimental-test',
    '--watch',
]

function optionName(token: string): string {
    const [name = token] = token.split('=', 1)
    return name.startsWith('--')
        ? `--${name.slice(2).replaceAll('_', '-')}`
        : name
}

/** `tokens` without the withheld flags and the separate values they take. */
export function withoutWithheldFlags(tokens: readonly string[]): string[] {
    const kept: string[] = []
    let skipValue = false
    for (const token of tokens) {
        if (skipValue && !token.startsWith('-')) {
            skipValue = false
            continue
        }
        skipValue = false
        const name = optionName(token)
        const withheld =
            WITHHELD_FLAGS.has(name) ||
            WITHHELD_PREFIXES.some((prefix) => name.startsWith(prefix))
        if (withheld) {
            skipValue = token.startsWith('-') && !token.includes('=')
            continue
        }
        kept.push(token)
    }
    return kept
}

/**
 * A variable's name as the environment keys it: Windows matches names in any case (`process.env.PATH` finds `Path`),
 * every other platform exactly.
 */
export function variableKey(
    name: string,
    platform: NodeJS.Platform = process.platform
): string {
    return platform === 'win32' ? name.toUpperCase() : name
}

/** An environment as it was at one moment, its names matched as the platform matches them (a plain copy is exact). */
export class EnvironmentSnapshot {
    readonly #values: ReadonlyMap<string, string | undefined>
    readonly #platform: NodeJS.Platform

    constructor(
        env: NodeJS.ProcessEnv,
        platform: NodeJS.Platform = process.platform
    ) {
        this.#platform = platform
        this.#values = new Map(
            Object.entries(env).map(([name, value]) => [
                variableKey(name, platform),
                value,
            ])
        )
    }

    get(name: string): string | undefined {
        return this.#values.get(variableKey(name, this.#platform))
    }
}

/**
 * The host's environment: the session's, without NODE_PATH (it plays no part in resolution) and with
 * NODE_OPTIONS dropped when it carries a withheld flag, whatever case Windows keeps their names in.
 */
export function hostEnvironment(
    env: NodeJS.ProcessEnv,
    platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
    const result: NodeJS.ProcessEnv = { ...env }
    for (const name of Object.keys(result))
        if (hostVariable(env, name, platform) === undefined) delete result[name]
    return result
}

/**
 * One variable of `hostEnvironment(env)`, read without copying `env`: what a host spawned now is given, which is what
 * a recorded variable read is checked against.
 */
export function hostVariable(
    env: NodeJS.ProcessEnv,
    name: string,
    platform: NodeJS.Platform = process.platform
): string | undefined {
    const key = variableKey(name, platform)
    if (key === 'NODE_PATH') return undefined
    const value = env[name]
    if (key !== 'NODE_OPTIONS' || value === undefined) return value
    const tokens = value.split(/\s+/u).filter(Boolean)
    return withoutWithheldFlags(tokens).length === tokens.length
        ? value
        : undefined
}

/**
 * The identity of the environment a host spawned now is given: a child spawned under another (a standby readied
 * before the session's environment changed) would give a plugin other values than a fresh one.
 */
export function environmentIdentity(
    env: NodeJS.ProcessEnv = process.env
): string {
    const host = hostEnvironment(env)
    return sha256(
        Object.keys(host)
            .sort()
            .map((name) => `${name}=${host[name] ?? ''}`)
            .join('\0')
    )
}

/** Spawns `node <entry>` with an IPC pipe (JSON serialization). */
export class NodeHostSpawner implements HostSpawner {
    readonly #entry: string
    readonly #cwd: string

    constructor(entry: string, cwd: string) {
        this.#entry = entry
        this.#cwd = cwd
    }

    spawn(): HostProcess {
        // A `.ts` entry is the workspace's own source (development and tests): Node strips its types and needs the
        // source condition to resolve the workspace packages it imports to their sources too.
        const source = this.#entry.endsWith('.ts')
            ? [`--conditions=${SOURCE_CONDITION}`]
            : []
        return new NodeHostProcess(
            spawn(
                process.execPath,
                [
                    ...withoutWithheldFlags(process.execArgv),
                    ...source,
                    this.#entry,
                ],
                {
                    cwd: this.#cwd,
                    env: hostEnvironment(process.env),
                    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
                    serialization: 'json',
                    windowsHide: true,
                }
            )
        )
    }
}

class NodeHostProcess implements HostProcess {
    readonly #child: ChildProcess
    #output = ''
    #exited = false
    readonly #exitListeners: ((detail: HostExitDetail) => void)[] = []

    constructor(child: ChildProcess) {
        this.#child = child
        const collect = (chunk: string) => {
            this.#output = (this.#output + chunk).slice(-OUTPUT_TAIL)
        }
        child.stdout?.setEncoding('utf8').on('data', collect)
        child.stderr?.setEncoding('utf8').on('data', collect)
        child.on('error', (error) => {
            collect(`\n${error.message}`)
            this.#exit(null, null)
        })
        child.on('exit', (code, signal) => this.#exit(code, signal))
    }

    get pid(): number | undefined {
        return this.#child.pid
    }

    send(message: Envelope): void {
        this.#child.send(message)
    }

    onMessage(listener: (message: unknown) => void): void {
        this.#child.on('message', listener)
    }

    onExit(listener: (detail: HostExitDetail) => void): void {
        this.#exitListeners.push(listener)
    }

    kill(): void {
        if (!this.#exited) this.#child.kill('SIGKILL')
    }

    #exit(code: number | null, signal: string | null): void {
        if (this.#exited) return
        this.#exited = true
        // Let the pipes drain the last output before quoting it.
        setImmediate(() => {
            const detail = {
                exitCode: code,
                signal,
                output: this.#output.trim(),
            }
            for (const listener of this.#exitListeners) listener(detail)
        })
    }
}
