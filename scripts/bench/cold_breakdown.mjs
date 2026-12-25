/* oxlint-disable no-console -- a bench prints its numbers */
// Where a one-shot `vite build` of the bench app spends its time, from process spawn to exit (architecture §8).
// Each run is a fresh process that drives TX's real Vite plugin with the real session, as `@tailwind-x/core/vite` builds it,
// except that the session's user-code host is the product's `ChildTailwindHost` over the product's `NodeHostSpawner`
// wrapped to timestamp every request and to let a disposed child exit on its own (so `--cpu-prof` can write its
// profile). Product code is not changed.
//
// node --conditions=@tailwind-x/source scripts/bench/cold_breakdown.mjs <edge> <first|stored> [runs=3] [--profile=<dir>]
//   first:  the knowledge store and `.tx/` removed before each run; stored: both kept (one warm-up run first).
//   --profile=<dir>: every run's parent process and host child write V8 CPU profiles there (read them with
//   profile_summary.mjs); the run's JSON names the pids, so the two profiles are told apart.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EDGES, load, median, REPO } from './env.mjs'

const here = fileURLToPath(import.meta.url)

/** The orchestrator: one app, `runs` fresh build processes, the medians of every mark and request. */
function orchestrate(args) {
    const profileDir =
        args.find((arg) => arg.startsWith('--profile='))?.slice(10) ?? null
    const [edge = '4.3.5', kind = 'first', runsArg] = args.filter(
        (arg) => !arg.startsWith('--')
    )
    if (!EDGES.includes(edge))
        throw new Error(`edge ${edge}: one of ${EDGES.join(', ')}`)
    if (kind !== 'first' && kind !== 'stored')
        throw new Error(`kind ${kind}: first or stored`)
    const runs = Number(runsArg ?? 3)
    return import('./fixture.mjs').then(({ writeApp }) => {
        const base = fs.realpathSync(
            fs.mkdtempSync(path.join(os.tmpdir(), `tx-cold-${edge}-`))
        )
        const root = path.join(base, 'app')
        fs.mkdirSync(root)
        writeApp(root, 'tx', edge)
        const outDir = path.join(base, 'out')
        const forget = () => {
            for (const name of ['node_modules/.cache/tailwind-x', '.tx'])
                fs.rmSync(path.join(root, name), {
                    recursive: true,
                    force: true,
                })
        }
        const run = (profile) => {
            const flags = profile
                ? ['--cpu-prof', `--cpu-prof-dir=${profile}`]
                : []
            const spawnedAt = performance.timeOrigin + performance.now()
            const t0 = performance.now()
            const stdout = execFileSync(
                process.execPath,
                [
                    ...flags,
                    '--conditions=@tailwind-x/source',
                    here,
                    '--once',
                    root,
                    outDir,
                ],
                {
                    encoding: 'utf8',
                    timeout: 300_000,
                    stdio: ['ignore', 'pipe', 'inherit'],
                }
            )
            const wallMs = performance.now() - t0
            const result = JSON.parse(stdout.trim().split('\n').at(-1))
            return {
                wallMs,
                // From spawn to the child's time origin: process creation and the start of Node's bootstrap.
                spawnToOriginMs: result.timeOrigin - spawnedAt,
                ...result,
            }
        }
        console.error(`[cold] ${edge} ${kind}: app in ${root}; warming up`)
        forget()
        run(null)
        if (profileDir) fs.mkdirSync(profileDir, { recursive: true })
        const loadBefore = load()
        const rows = []
        for (let n = 0; n < runs; n++) {
            if (kind === 'first') forget()
            rows.push(run(profileDir))
        }
        const loadAfter = load()
        report(edge, kind, rows, loadBefore, loadAfter)
        if (process.env.TX_COLD_JSON)
            fs.writeFileSync(
                process.env.TX_COLD_JSON,
                JSON.stringify(
                    { edge, kind, loadBefore, loadAfter, rows },
                    null,
                    1
                )
            )
        // TX_COLD_STORE_COPY=<dir>: keep the last run's store, to compare records between variants.
        if (process.env.TX_COLD_STORE_COPY)
            fs.cpSync(
                path.join(root, 'node_modules/.cache/tailwind-x'),
                process.env.TX_COLD_STORE_COPY,
                { recursive: true }
            )
        fs.rmSync(base, { recursive: true, force: true })
    })
}

const ms = (value) => String(Math.round(value)).padStart(6)

function report(edge, kind, rows, loadBefore, loadAfter) {
    const med = (pick) => median(rows.map(pick))
    console.log(
        `\n## ${edge}, ${kind === 'first' ? 'very first build (store removed)' : 'knowledge stored'}, median of ${rows.length}`
    )
    console.log(`load before ${loadBefore}; after ${loadAfter}`)
    console.log(`process wall (spawn to exit) ${ms(med((r) => r.wallMs))} ms`)
    console.log(
        '\nparent timeline (ms since spawn; segment = this mark minus the one before):'
    )
    const names = rows[0].marks.map((mark) => mark.name)
    let previous = 0
    for (const name of names) {
        const at = med(
            (r) => r.spawnToOriginMs + r.marks.find((m) => m.name === name).at
        )
        console.log(
            `  ${ms(at)}  +${ms(at - previous)
                .trim()
                .padStart(5)}  ${name}`
        )
        previous = at
    }
    console.log(
        `  ${ms(med((r) => r.wallMs))}  +${ms(med((r) => r.wallMs) - previous)
            .trim()
            .padStart(5)}  process exit`
    )
    console.log(
        '\nhost child requests (ms since spawn: start, end; compute = child-side; ipc = total - compute):'
    )
    const keys = rows[0].requests.map(
        (request, index) => `${index}:${request.kind}`
    )
    for (const key of keys) {
        const index = Number(key.split(':')[0])
        const pick = (field) =>
            med(
                (r) =>
                    (r.requests[index]?.[field] ?? Number.NaN) +
                    (field === 'start' || field === 'end'
                        ? r.spawnToOriginMs
                        : 0)
            )
        const compute = med((r) => r.requests[index]?.computeMs ?? Number.NaN)
        const total = med((r) => r.requests[index]?.totalMs ?? Number.NaN)
        console.log(
            `  ${key.padEnd(14)} ${ms(pick('start'))} -> ${ms(pick('end'))}  compute ${ms(compute)}  total ${ms(total)}  ipc ${ms(total - compute)}`
        )
    }
    console.log('\nhost child lifecycle:')
    for (const name of Object.keys(rows[0].child).filter(
        (key) => key !== 'pid'
    ))
        console.log(
            `  ${name.padEnd(30)} ${ms(med((r) => r.child[name] + r.spawnToOriginMs))}`
        )
    console.log('\nsession stage lines of the first revision (median ms):')
    for (const stage of rows[0].stages) {
        const value = med(
            (r) =>
                r.stages.find((s) => s.stage === stage.stage)?.ms ?? Number.NaN
        )
        console.log(
            `  ${stage.stage.padEnd(24)} ${ms(value)}  (${stage.notes})`
        )
    }
    console.log(
        `\npids of the last run: parent ${rows.at(-1).pid}, host child ${rows.at(-1).child.pid ?? '-'}`
    )
}

/** A workspace package's source module, as a URL. */
const src = (file) => pathToFileURL(path.join(REPO, 'packages', file)).href

/** One build in this process: Vite + TX's plugin, with a timeline of marks and every host request. */
async function once([root, outDir]) {
    const marks = []
    const mark = (name) => marks.push({ name, at: performance.now() })
    mark('script start (Node boot + this module)')
    const { loadVite, viteConfig } = await import('./env.mjs')
    const { vite } = await loadVite()
    mark('Vite imported')
    // TX_COLD_DIST=<facade dist dir>: the bundled `@tailwind-x/core/vite` as a user installs it, uninstrumented (the
    // source-run tax: type stripping and per-module loading of the workspace sources).
    const dist = process.env.TX_COLD_DIST
    if (dist) {
        const { default: tx } = await import(
            pathToFileURL(path.join(dist, 'vite.js')).href
        )
        const bundled = tx()
        mark('TX plugin imported (dist)')
        await vite.build({
            ...viteConfig(vite, 'tx', root, bundled),
            build: { outDir, emptyOutDir: true },
        })
        mark('vite.build resolved')
        process.stdout.write(
            `${JSON.stringify({ timeOrigin: performance.timeOrigin, monotonicZeroUs: 0, pid: process.pid, marks, requests: [], child: {}, stages: [] })}\n`
        )
        return
    }
    const { TxVitePlugin } = await import(src('hosts/src/vite/vite_plugin.ts'))
    const { Session } = await import(src('session/src/index.ts'))
    const tailwind = await import(src('tailwind/src/index.ts'))
    mark('TX plugin, session and host client imported')

    const requests = []
    const child = {}
    const host = new tailwind.ChildTailwindHost({
        spawner: new TimedSpawner(
            new tailwind.NodeHostSpawner(tailwind.defaultChildEntry(), root),
            child
        ),
    })
    const timed = timedHost(host, requests)
    let session = null
    const plugin = new TxVitePlugin({}, async (options) => {
        mark('Session.start called (buildStart)')
        session = await Session.start({
            root: options.root,
            ...(options.configFile === undefined
                ? {}
                : { configFile: options.configFile }),
            css: 'served',
            host: timed,
        })
        mark('Session.start resolved')
        const apply = session.apply.bind(session)
        session.apply = async (changes) => {
            mark('apply begins')
            const revision = await apply(changes)
            mark('apply (build + commit) resolved')
            return revision
        }
        const renderTypes = session.renderTypes.bind(session)
        session.renderTypes = async (revision) => {
            mark('renderTypes begins')
            const result = await renderTypes(revision)
            mark('renderTypes resolved')
            return result
        }
        const dispose = session.dispose.bind(session)
        session.dispose = async () => {
            mark('dispose begins (closeBundle)')
            await dispose()
            mark('dispose resolved')
        }
        return session
    }).plugins()
    mark('plugin constructed')
    await vite.build({
        ...viteConfig(vite, 'tx', root, plugin),
        build: { outDir, emptyOutDir: true },
    })
    mark('vite.build resolved')
    const stages = (session?.current?.stages ?? []).map((stage) => ({
        stage: stage.stage,
        ms: stage.ms,
        notes: Object.entries(stage.notes)
            .map(([name, value]) => `${name} ${value}`)
            .join(', '),
    }))
    process.stdout.write(
        `${JSON.stringify({
            timeOrigin: performance.timeOrigin,
            // The monotonic clock (V8 profile timestamps, microseconds) at performance.now() = 0.
            monotonicZeroUs:
                Number(process.hrtime.bigint() / 1000n) -
                performance.now() * 1000,
            pid: process.pid,
            marks,
            requests,
            child,
            stages,
        })}\n`
    )
}

/** The product spawner, with the child's spawn, first message and exit timed, and a kill that lets it exit itself. */
class TimedSpawner {
    #inner
    #child

    constructor(inner, child) {
        this.#inner = inner
        this.#child = child
    }

    spawn() {
        const child = this.#child
        child['spawn called'] = performance.now()
        const hosted = this.#inner.spawn()
        child.pid = hosted.pid
        let first = true
        hosted.onMessage(() => {
            if (!first) return
            first = false
            child['ready message (boot + main)'] = performance.now()
        })
        let exited = false
        hosted.onExit(() => {
            exited = true
            child['exited'] = performance.now()
        })
        return {
            get pid() {
                return hosted.pid
            },
            send: (message) => hosted.send(message),
            onMessage: (listener) => hosted.onMessage(listener),
            onExit: (listener) => hosted.onExit(listener),
            // A disposed child exits by itself (and writes its profile); kill it only if it has not within 5 s.
            kill: () => {
                if (exited) return
                const timer = setTimeout(() => hosted.kill(), 5_000)
                hosted.onExit(() => clearTimeout(timer))
            },
        }
    }
}

/** A `TailwindHost` that records each request's start, end, child compute time and round trip. */
function timedHost(host, requests) {
    return new Proxy(host, {
        get(target, name) {
            const value = Reflect.get(target, name, target)
            if (typeof value !== 'function') return value
            if (name === 'dispose' || name === 'restart')
                return value.bind(target)
            return async (...args) => {
                const row = { kind: String(name), start: performance.now() }
                requests.push(row)
                const reply = await value.apply(target, args)
                row.end = performance.now()
                row.computeMs = reply?.computeMs
                row.totalMs = reply?.totalMs
                return reply
            }
        },
    })
}

// Dispatch last: the classes above must be initialized before `once` uses them.
if (process.argv[2] === '--once') await once(process.argv.slice(3))
else await orchestrate(process.argv.slice(2))
