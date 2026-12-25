/* oxlint-disable no-console -- a bench prints its numbers */
// What loading TX's code costs before any work: the session process's import of `@tailwind-x/core/vite`, and the user-code
// host child's boot to its ready message, each from the workspace sources (type stripping, one file per module) and
// from the bundled facade a user installs. Fresh processes; medians of `runs`.
// node scripts/bench/load_costs.mjs <facade dist dir> [runs=7]
import { execFileSync, spawn } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { load, median, REPO } from './env.mjs'

const [dist, runsArg] = process.argv.slice(2)
if (!dist) throw new Error('usage: load_costs.mjs <facade dist dir> [runs]')
const runs = Number(runsArg ?? 7)
const SOURCE = '--conditions=@tailwind-x/source'

/** In a fresh process: the ms an `import()` of `url` takes, and the process wall. */
function importCost(url, flags) {
    const t0 = performance.now()
    const out = execFileSync(
        process.execPath,
        [
            ...flags,
            '--input-type=module',
            '-e',
            `const t = performance.now(); await import(${JSON.stringify(url)}); console.log(performance.now() - t)`,
        ],
        { encoding: 'utf8' }
    )
    return { importMs: Number(out.trim()), wallMs: performance.now() - t0 }
}

/** Spawn to the child's first IPC message (its ready record), then kill it. */
function childBoot(entry, flags) {
    return new Promise((resolve, reject) => {
        const t0 = performance.now()
        const child = spawn(process.execPath, [...flags, entry], {
            stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
            serialization: 'json',
        })
        child.once('message', () => {
            resolve(performance.now() - t0)
            child.kill('SIGKILL')
        })
        child.once('error', reject)
    })
}

const cases = {
    'node -e 0 (baseline)': () => importCost('data:text/javascript,', []),
    'import @tailwind-x/core/vite, sources': () =>
        importCost(
            pathToFileURL(path.join(REPO, 'packages/hosts/src/vite/index.ts'))
                .href,
            [SOURCE]
        ),
    'import @tailwind-x/core/vite, dist': () =>
        importCost(pathToFileURL(path.join(dist, 'vite.js')).href, []),
}
console.log(`load before ${load()}`)
for (const [name, measure] of Object.entries(cases)) {
    const rows = Array.from({ length: runs }, measure)
    console.log(
        `${name.padEnd(36)} import ${median(rows.map((r) => r.importMs))
            .toFixed(0)
            .padStart(5)} ms, process ${median(rows.map((r) => r.wallMs))
            .toFixed(0)
            .padStart(5)} ms`
    )
}
const boots = {
    'host child boot, sources': [
        path.join(REPO, 'packages/tailwind/src/child/main.ts'),
        [SOURCE],
    ],
    'host child boot, dist': [path.join(dist, 'child/main.js'), []],
}
for (const [name, [entry, flags]] of Object.entries(boots)) {
    const rows = []
    for (let n = 0; n < runs; n++) rows.push(await childBoot(entry, flags))
    console.log(
        `${name.padEnd(36)} spawn to ready ${median(rows).toFixed(0).padStart(5)} ms`
    )
}
console.log(`load after ${load()}`)
