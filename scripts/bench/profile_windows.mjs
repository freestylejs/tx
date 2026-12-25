/* oxlint-disable no-console -- a bench prints its numbers */
// CPU by phase and by owner for one run of cold_breakdown.mjs --profile: the parent's samples split at the run's
// marks, the host child's at its requests (both on the monotonic clock V8 stamps its samples with). Each phase shows
// how its sampled time divides between Tailwind's own code, each TX package, Vite/rolldown, Node (module loading
// included), GC and idle.
// node scripts/bench/profile_windows.mjs <run.json> <profileDir> [row=-1]
import fs from 'node:fs'
import path from 'node:path'

const [jsonFile, dir, rowArg] = process.argv.slice(2)
const runs = JSON.parse(fs.readFileSync(jsonFile, 'utf8'))
const row = runs.rows.at(Number(rowArg ?? -1))
const zero = row.monotonicZeroUs
const profileOf = (pid) => {
    const name = fs
        .readdirSync(dir)
        .find(
            (file) => file.includes(`.${pid}.`) && file.endsWith('.cpuprofile')
        )
    if (!name) throw new Error(`no profile for pid ${pid} in ${dir}`)
    return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))
}

function ownerOf(frame) {
    const { url, functionName } = frame
    if (functionName === '(garbage collector)') return 'gc'
    if (functionName === '(idle)') return 'idle'
    if (!url) return 'native/program'
    if (url.includes('/tailwindcss/') || url.includes('@tailwindcss'))
        return 'tailwindcss'
    if (url.startsWith('node:')) return 'node'
    if (url.startsWith('wasm:')) return 'wasm'
    const own = /\/packages\/([^/]+)\/src\//u.exec(url)
    if (own && !url.includes('/node_modules/')) return `tx:${own[1]}`
    const dep =
        /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/u.exec(
            url
        )
    return dep ? dep[1] : 'other'
}

/** Sampled ms per owner within each [from, to) window (ms on the run's performance clock). */
function split(profile, windows) {
    const byId = new Map(profile.nodes.map((node) => [node.id, node]))
    const result = windows.map(() => new Map())
    let time = profile.startTime
    for (let index = 0; index < profile.samples.length; index += 1) {
        time += profile.timeDeltas[index] ?? 0
        const at = (time - zero) / 1000
        const ms = (profile.timeDeltas[index + 1] ?? 0) / 1000
        const slot = windows.findIndex((w) => at >= w.from && at < w.to)
        if (slot < 0) continue
        const owner = ownerOf(byId.get(profile.samples[index]).callFrame)
        result[slot].set(owner, (result[slot].get(owner) ?? 0) + ms)
    }
    return result
}

function print(title, windows, splits) {
    console.log(`\n${title}`)
    for (const [index, window] of windows.entries()) {
        const owners = [...splits[index]].sort((a, b) => b[1] - a[1])
        const busy = owners
            .filter(([owner]) => owner !== 'idle')
            .reduce((sum, [, ms]) => sum + ms, 0)
        const parts = owners
            .filter(([, ms]) => ms >= 2)
            .map(([owner, ms]) => `${owner} ${ms.toFixed(0)}`)
            .join(', ')
        console.log(
            `  ${window.name.padEnd(44)} ${String(Math.round(window.to - window.from)).padStart(6)} ms wall, ${busy.toFixed(0).padStart(5)} ms busy: ${parts}`
        )
    }
}

const marks = row.marks
const parentWindows = marks.map((mark, index) => ({
    name: mark.name,
    from: index === 0 ? -1e9 : marks[index - 1].at,
    to: mark.at,
}))
parentWindows.push({
    name: 'after vite.build',
    from: marks.at(-1).at,
    to: 1e12,
})
print(
    `parent ${row.pid} (process wall ${Math.round(row.wallMs)} ms)`,
    parentWindows,
    split(profileOf(row.pid), parentWindows)
)

if (row.child.pid !== undefined) {
    const ready = row.child['ready message (boot + main)']
    const windows = [
        {
            name: 'boot + child main imports',
            from: row.child['spawn called'],
            to: ready,
        },
    ]
    let previous = ready
    for (const request of row.requests) {
        if (request.start > previous)
            windows.push({
                name: '(between requests)',
                from: previous,
                to: request.start,
            })
        windows.push({
            name: request.kind,
            from: request.start,
            to: request.end,
        })
        previous = request.end
    }
    windows.push({ name: '(after last request)', from: previous, to: 1e12 })
    print(
        `host child ${row.child.pid}`,
        windows,
        split(profileOf(row.child.pid), windows)
    )
}
