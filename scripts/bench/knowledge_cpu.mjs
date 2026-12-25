/* oxlint-disable no-console -- a bench prints its numbers */
// CPU time (user + system, `process.cpuUsage`) of each host request of one build, with the host's service in the
// session's process (in_process_host.mjs), so a busy machine moves the numbers less than wall times. Each run is a
// fresh process: one `Session.start` + `build` of the bench app, as the Vite host's first revision.
// node --conditions=@tailwind-x/source scripts/bench/knowledge_cpu.mjs <edge> <first|stored> [runs=5]
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EDGES, load, median, REPO } from './env.mjs'

const here = fileURLToPath(import.meta.url)

async function once(root) {
    const { Session } = await import(
        pathToFileURL(path.join(REPO, 'packages/session/src/session.ts')).href
    )
    const { InProcessHost } = await import('./in_process_host.mjs')
    const host = new InProcessHost()
    const rows = []
    const timed = new Proxy(host, {
        get(target, name) {
            const value = Reflect.get(target, name, target)
            if (typeof value !== 'function' || name === 'dispose')
                return typeof value === 'function' ? value.bind(target) : value
            return async (...args) => {
                const cpu = process.cpuUsage()
                const t0 = performance.now()
                const reply = await value.apply(target, args)
                const used = process.cpuUsage(cpu)
                rows.push({
                    kind: String(name),
                    cpuMs: (used.user + used.system) / 1000,
                    wallMs: performance.now() - t0,
                })
                return reply
            }
        },
    })
    const cpu = process.cpuUsage()
    const session = await Session.start({ root, css: 'served', host: timed })
    await session.build()
    const used = process.cpuUsage(cpu)
    await session.dispose()
    process.stdout.write(
        `${JSON.stringify({ rows, totalCpuMs: (used.user + used.system) / 1000 })}\n`
    )
}

async function orchestrate([edge = '4.3.5', kind = 'first', runsArg]) {
    if (!EDGES.includes(edge)) throw new Error(`edge ${edge}`)
    const runs = Number(runsArg ?? 5)
    const { writeApp } = await import('./fixture.mjs')
    const root = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), `tx-kcpu-${edge}-`))
    )
    writeApp(root, 'tx', edge)
    const forget = () =>
        fs.rmSync(path.join(root, 'node_modules/.cache/tailwind-x'), {
            recursive: true,
            force: true,
        })
    const run = () =>
        JSON.parse(
            execFileSync(
                process.execPath,
                ['--conditions=@tailwind-x/source', here, '--once', root],
                { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }
            )
                .trim()
                .split('\n')
                .at(-1)
        )
    forget()
    run()
    const loadBefore = load()
    const results = []
    for (let n = 0; n < runs; n++) {
        if (kind === 'first') forget()
        results.push(run())
    }
    const kinds = [
        'config',
        'loadState',
        'level1',
        'level2',
        'facts',
        'scan',
        'build',
    ]
    const cell = (k) => {
        const cpu = median(
            results.map((r) =>
                r.rows
                    .filter((x) => x.kind === k)
                    .reduce((s, x) => s + x.cpuMs, 0)
            )
        )
        return `${k} ${Math.round(cpu)}`
    }
    console.log(
        `${edge} ${kind} ${process.env.TXP_TAG ?? ''}`.padEnd(32),
        `cpu ms (median of ${runs}): total ${Math.round(median(results.map((r) => r.totalCpuMs)))}  ${kinds.map(cell).join('  ')}  | load ${loadBefore} -> ${load()}`
    )
    fs.rmSync(root, { recursive: true, force: true })
}

if (process.argv[2] === '--once') await once(process.argv[3])
else await orchestrate(process.argv.slice(2))
