// The commands of the packed-consumer matrix (architecture I16) and what each case records: every command with
// its exit code, wall time and last lines, and every check with what it found.
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'

/**
 * A consumer's environment: the caller's, without what a package manager's script runner adds. `pnpm run` exports
 * `NODE_PATH` (its virtual store) and `npm_*` settings; a consumer must see neither, or a missing Tailwind would be
 * found through them.
 */
export function consumerEnv(extra = {}) {
    const env = {}
    for (const [key, value] of Object.entries(process.env))
        if (
            !/^(?:npm_|PNPM_|pnpm_)/u.test(key) &&
            !['NODE_PATH', 'INIT_CWD', 'NODE_OPTIONS'].includes(key)
        )
            env[key] = value
    return {
        ...env,
        CI: '1',
        NO_COLOR: '1',
        npm_config_audit: 'false',
        npm_config_fund: 'false',
        npm_config_update_notifier: 'false',
        NEXT_TELEMETRY_DISABLED: '1',
        ...extra,
    }
}

const tail = (text, count = 6) =>
    text
        .split('\n')
        .map((line) => line.trimEnd())
        .filter((line) => line.trim() !== '')
        .slice(-count)

/** One case on one manager: its steps, in order; it fails when a step fails. */
export class CaseRecord {
    constructor(manager, id, title) {
        this.manager = manager
        this.id = id
        this.title = title
        this.steps = []
        this.notes = []
        this.started = Date.now()
    }

    get ok() {
        return this.steps.every((step) => step.ok)
    }

    /**
     * Runs `argv` in `cwd`. `expect` is the exit code that passes (`null`: any code passes, the caller checks the
     * output). Returns the code and the combined output.
     */
    exec(label, argv, { cwd, env = {}, expect = 0, timeoutMs = 600_000 } = {}) {
        const started = Date.now()
        const result = spawnSync(argv[0], argv.slice(1), {
            cwd,
            encoding: 'utf8',
            env: consumerEnv(env),
            timeout: timeoutMs,
            maxBuffer: 64 * 1024 * 1024,
        })
        const output = `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`
        const code = result.status ?? -1
        const ok = expect === null || code === expect
        this.steps.push({
            label,
            command: argv.join(' '),
            code,
            ok,
            ms: Date.now() - started,
            lines: tail(output),
        })
        return { code, ok, output }
    }

    /** A check: `work` returns what it found, or throws what is wrong. */
    check(label, work) {
        const started = Date.now()
        try {
            const found = work()
            this.steps.push({
                label,
                ok: true,
                ms: Date.now() - started,
                lines: found === undefined ? [] : [String(found)],
            })
            return true
        } catch (error) {
            this.steps.push({
                label,
                ok: false,
                ms: Date.now() - started,
                lines: [String(error instanceof Error ? error.message : error)],
            })
            return false
        }
    }

    async checkAsync(label, work) {
        const started = Date.now()
        try {
            const found = await work()
            this.steps.push({
                label,
                ok: true,
                ms: Date.now() - started,
                lines: found === undefined ? [] : [String(found)],
            })
            return true
        } catch (error) {
            this.steps.push({
                label,
                ok: false,
                ms: Date.now() - started,
                lines: [String(error instanceof Error ? error.message : error)],
            })
            return false
        }
    }

    note(text) {
        this.notes.push(text)
    }

    /** A step that failed outside a command (a precondition, a crash of the harness itself). */
    fail(label, reason) {
        this.steps.push({ label, ok: false, ms: 0, lines: [reason] })
    }

    toJSON() {
        return {
            manager: this.manager,
            case: this.id,
            title: this.title,
            ok: this.ok,
            ms: Date.now() - this.started,
            steps: this.steps,
            notes: this.notes,
        }
    }
}

/** A port nothing listens on. */
export function freePort() {
    return new Promise((resolve, reject) => {
        const server = createServer()
        server.unref()
        server.on('error', reject)
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address()
            server.close(() => resolve(port))
        })
    })
}

/** Starts a server process and resolves once its output matches `ready`; `stop()` ends it. */
export async function serve(
    record,
    label,
    argv,
    { cwd, ready, env = {}, timeoutMs = 120_000 }
) {
    const started = Date.now()
    const child = spawn(argv[0], argv.slice(1), {
        cwd,
        env: consumerEnv(env),
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
    })
    let log = ''
    const stop = () => {
        try {
            process.kill(-child.pid, 'SIGTERM')
        } catch {
            // Already gone.
        }
    }
    const up = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), timeoutMs)
        const listen = (chunk) => {
            log += chunk
            if (ready.test(log)) {
                clearTimeout(timer)
                resolve(true)
            }
        }
        child.stdout.on('data', listen)
        child.stderr.on('data', listen)
        child.on('exit', () => {
            clearTimeout(timer)
            resolve(false)
        })
    })
    record.steps.push({
        label,
        command: argv.join(' '),
        ok: up,
        ms: Date.now() - started,
        lines: tail(log, 4),
    })
    if (!up) {
        stop()
        return null
    }
    return { stop, log: () => log }
}
