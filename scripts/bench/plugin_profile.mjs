/* oxlint-disable no-console -- a bench prints its numbers */
// Where a plugin edit's time goes: the bench's TX app in a Session driven as the Vite host drives it (apply the
// file event; then, unawaited by the HMR answer, renderTypes and warm), with the session's stage lines, every host
// request (child compute and round trip), the host's spawns, and the first recorded read the reload check found
// changed. The session runs from the workspace sources (a host can only be instrumented there); the user-code host
// child it spawns is the bundled one a user installs (`packages/core/dist/child/main.js`, `pnpm -r build`).
// Two variants: `comment` (only a comment of the plugin changes: its output is the same) and `utility` (a utility the
// app already names is added, then removed again, alternately).
// node --conditions=@tailwind-x/source scripts/bench/plugin_profile.mjs <edge> [edits=3]
// Under `--cpu-prof --cpu-prof-dir=<dir>` (the child inherits both), a replaced child is asked to exit (a `dispose`
// request) instead of being killed, so every child writes its own profile (read them with profile_summary.mjs).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { EDGES, load, REPO } from './env.mjs'
import { MARK, PLUGIN, TARGETS, writeApp } from './fixture.mjs'

const [edgeArg, editsArg] = process.argv.slice(2)
const edge = edgeArg ?? '4.3.5'
const edits = Number(editsArg ?? 3)
if (!EDGES.includes(edge))
    throw new Error(`edge ${edge}: one of ${EDGES.join(', ')}`)
const src = (file) => pathToFileURL(path.join(REPO, 'packages', file)).href
const { Session } = await import(src('session/src/session.ts'))
const { envelopeOf, HostRequest } = await import(
    src('model/src/host/protocol.ts')
)
const profiling = process.execArgv.some((flag) => flag.startsWith('--cpu-prof'))
const tailwind = await import(src('tailwind/src/index.ts'))
const childEntry = path.join(REPO, 'packages/core/dist/child/main.js')
if (!fs.existsSync(childEntry))
    throw new Error(`${childEntry} is missing: run pnpm -r build first`)

const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), `tx-plugin-${edge}-`))
)
writeApp(root, 'tx', edge)
// The raw module that uses `plugin-mark` also names `plugin-extra`, which only the `utility` edits define.
const raw = path.join(root, 'src/raw/r04.ts')
fs.writeFileSync(
    raw,
    fs
        .readFileSync(raw, 'utf8')
        .replace('plugin-mark', 'plugin-mark plugin-extra')
)
const pluginFile = path.join(root, TARGETS.plugin)
const withExtra = (offset) =>
    `export default function ({ addUtilities }) {\n    addUtilities({ '.plugin-mark': { 'outline-width': '${MARK}' } })\n    addUtilities({ '.plugin-extra': { 'outline-offset': '${offset}' } })\n}\n`

const round = (ms) => Math.round(ms)
let requests = []
const spawned = []
const changed = []

/** The product spawner, with each child's spawn and first message timed. */
class TimedSpawner {
    #inner = new tailwind.NodeHostSpawner(childEntry, root)

    spawn() {
        const row = { at: performance.now(), readyMs: null }
        spawned.push(row)
        const hosted = this.#inner.spawn()
        let first = true
        hosted.onMessage(() => {
            if (first) row.readyMs = performance.now() - row.at
            first = false
        })
        row.pid = hosted.pid
        if (!profiling) return hosted
        let exited = false
        hosted.onExit(() => {
            exited = true
        })
        return {
            get pid() {
                return hosted.pid
            },
            send: (message) => hosted.send(message),
            onMessage: (listener) => hosted.onMessage(listener),
            onExit: (listener) => hosted.onExit(listener),
            // Exit by itself, writing its profile; killed only if it has not within 5 s.
            kill: () => {
                if (exited) return
                try {
                    hosted.send(
                        envelopeOf(HostRequest, { id: 1e9, kind: 'dispose' })
                    )
                } catch {
                    hosted.kill()
                    return
                }
                const timer = setTimeout(() => hosted.kill(), 5_000)
                hosted.onExit(() => clearTimeout(timer))
            },
        }
    }
}

/** The product's reload check, recording the first changed read it finds. */
class RecordingCheck {
    #inner = new tailwind.FileReadSetCheck()

    firstChanged(at, readSet) {
        const entry = this.#inner.firstChanged(at, readSet)
        if (entry !== null)
            changed.push({
                kind: entry.kind,
                scope: entry.scope,
                path: entry.path,
                reads: readSet.entries.length,
            })
        return entry
    }
}

const inner = new tailwind.ChildTailwindHost({
    spawner: new TimedSpawner(),
    readSetCheck: new RecordingCheck(),
})
const host = new Proxy(inner, {
    get(target, name) {
        const value = Reflect.get(target, name, target)
        if (typeof value !== 'function') return value
        if (name === 'dispose' || name === 'restart') return value.bind(target)
        return async (...args) => {
            const row = { kind: String(name), start: performance.now() }
            requests.push(row)
            const reply = await value.apply(target, args)
            row.ms = performance.now() - row.start
            row.computeMs = reply?.computeMs
            row.totalMs = reply?.totalMs
            return reply
        }
    },
})

const stageLines = (revision) =>
    revision.stages.map((stage) => {
        const notes = Object.entries(stage.notes)
            .map(([name, value]) => `${name} ${value}`)
            .join(', ')
        return `      ${stage.stage.padEnd(26)} ${String(round(stage.ms)).padStart(6)} ms${notes ? `  (${notes})` : ''}`
    })
const requestLines = (list, t0) =>
    list.map(
        (row) =>
            `      ${row.kind.padEnd(14)} at +${String(round(row.start - t0)).padStart(5)}  wall ${String(round(row.ms)).padStart(5)}  compute ${String(round(row.computeMs ?? Number.NaN)).padStart(5)}  total ${String(round(row.totalMs ?? Number.NaN)).padStart(5)}  ipc+wait ${String(round((row.totalMs ?? Number.NaN) - (row.computeMs ?? Number.NaN))).padStart(5)}`
    )

/** One timed phase: its requests, spawns and reload findings. */
async function phase(label, work) {
    requests = []
    const spawnsBefore = spawned.length
    const changedBefore = changed.length
    const t0 = performance.now()
    const result = await work()
    const ms = performance.now() - t0
    console.log(`    ${label}: ${round(ms)} ms`)
    for (const row of spawned.slice(spawnsBefore))
        console.log(
            `      child ${row.pid} spawned at +${round(row.at - t0)}, first message after ${round(row.readyMs ?? Number.NaN)} ms`
        )
    for (const row of changed.slice(changedBefore))
        console.log(
            `      reload check: ${row.kind} (${row.scope}) ${row.path} changed (of ${row.reads} recorded reads)`
        )
    for (const line of requestLines(requests, t0)) console.log(line)
    return { result, ms }
}

/** One edit as the Vite host makes it: apply (the HMR answer waits for it), then renderTypes and warm. */
async function edit(label, text) {
    fs.writeFileSync(pluginFile, text)
    const before = session.css()
    console.log(`\n  ${label}`)
    const applied = await phase('apply', () =>
        session.apply([{ file: pluginFile, kind: 'change' }])
    )
    const revision = applied.result
    console.log(`      stages (sum ${round(revision.wallMs)} ms):`)
    for (const line of stageLines(revision)) console.log(line)
    const after = session.css()
    console.log(
        `      CSS ${after === before ? 'unchanged' : 'changed'}; plugin-extra ${/\.plugin-extra/u.test(after) ? 'defined' : 'absent'}`
    )
    await phase('renderTypes', () => session.renderTypes())
    await phase('warm', () => session.warm())
    return applied.ms
}

console.log(`# plugin edit profile, Tailwind ${edge}; load ${load()}`)
const session = await Session.start({ root, css: 'served', host })
try {
    console.log('\n  first revision (empty store) and its between-edit work')
    const first = await phase('apply', () => session.apply([]))
    for (const line of stageLines(first.result)) console.log(line)
    await phase('renderTypes', () => session.renderTypes())
    await phase('warm', () => session.warm())
    const summary = { comment: [], utilityAdd: [], utilityRemove: [] }
    console.log('\n## comment: only a comment changes, the output is the same')
    for (let n = 0; n < edits; n++)
        summary.comment.push(
            await edit(`comment edit ${n + 1}`, `// note ${n}\n${PLUGIN(MARK)}`)
        )
    console.log(
        '\n## utility: plugin-extra added (named by src/raw/r04.ts), then removed, alternately'
    )
    for (let n = 0; n < edits; n++) {
        summary.utilityAdd.push(
            await edit(`utility added ${n + 1}`, withExtra(`${n + 1}px`))
        )
        summary.utilityRemove.push(
            await edit(`utility removed ${n + 1}`, PLUGIN(MARK))
        )
    }
    console.log(`\nload ${load()}; host spawns ${inner.spawns}`)
    console.log(
        JSON.stringify({
            edge,
            load: load(),
            apply: Object.fromEntries(
                Object.entries(summary).map(([k, v]) => [k, v.map(round)])
            ),
        })
    )
} finally {
    await session.dispose()
    fs.rmSync(root, { recursive: true, force: true })
}
