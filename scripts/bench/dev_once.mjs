// One dev server over a bench app: it serves the page once, then times each edit from the file write until the server
// serves what the edit changed. Vite's own watcher reports the write; nothing is emitted by hand. After the first
// page it settles (SETTLE_MS, then until TX's types have been still for QUIET_MS); after each edit's update has been
// served it waits the idle gap (`gapMs`, dev_cases.mjs EDIT_GAP_MS; 0 edits back to back) before the next edit.
// One case per process (dev_cases.mjs): the app's files are reset to the fixture first, as a restarted dev server over
// a clean checkout with the knowledge stored by earlier runs.
// Prints one JSON line. node [--conditions=@tailwind-x/source] scripts/bench/dev_once.mjs <tx|plain> <edge> <root> <runs> <case> <gapMs>
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { devEdits } from './dev_cases.mjs'
import { loadPlugin, loadVite, viteConfig } from './env.mjs'
import { appFiles, TARGETS } from './fixture.mjs'

const [kind, edge, root, runsText, caseName, gapText] = process.argv.slice(2)
const runs = Number(runsText)
const gapMs = Number(gapText)
if (!Number.isInteger(gapMs) || gapMs < 0)
    throw new Error(`gap ${gapText}: a whole number of ms`)
const files = appFiles(kind)
for (const [file, text] of Object.entries(files)) {
    const at = path.join(root, file)
    if (!fs.existsSync(at) || fs.readFileSync(at, 'utf8') !== text)
        fs.writeFileSync(at, text)
}
const SETTLE_MS = 1500
const QUIET_MS = 750
const DEADLINE_MS = 30_000
const url = (file) => `/${file}`

const started = performance.now()
const { vite } = await loadVite()
const server = await vite.createServer({
    ...viteConfig(vite, kind, root, await loadPlugin(kind, edge)),
    server: { middlewareMode: true, ws: false },
})
const served = async (file) =>
    (await server.transformRequest(url(file)))?.code ?? ''

/** Polls every target until each serves its expectation; the time of each, from `t0`. */
async function until(t0, targets) {
    const at = new Map()
    while (at.size < targets.length) {
        if (performance.now() - t0 > DEADLINE_MS)
            throw new Error(
                `${kind} ${edge}: no update within ${DEADLINE_MS} ms: ${targets.filter((t) => !at.has(t.file)).map((t) => t.file)}`
            )
        for (const target of targets)
            if (!at.has(target.file) && target.test(await served(target.file)))
                at.set(target.file, performance.now() - t0)
        await sleep(2)
    }
    return {
        ms: Math.max(...at.values()),
        cssMs: at.get(TARGETS.css),
        moduleMs: Math.max(
            ...[...at]
                .filter(([file]) => file !== TARGETS.css)
                .map(([, ms]) => ms),
            0
        ),
    }
}

/** The newest mtime under `.tx` (TX's rendered types), or 0. */
function typesWritten(directory = path.join(root, '.tx')) {
    let newest = 0
    for (const entry of fs.existsSync(directory)
        ? fs.readdirSync(directory, { withFileTypes: true })
        : []) {
        const file = path.join(directory, entry.name)
        newest = Math.max(
            newest,
            entry.isDirectory() ? typesWritten(file) : fs.statSync(file).mtimeMs
        )
    }
    return newest
}

/** Waits SETTLE_MS, then until `.tx` has been still for QUIET_MS, so a type render never overlaps the next edit. */
async function settle() {
    await sleep(SETTLE_MS)
    let last = typesWritten()
    for (let still = 0; still < QUIET_MS; still += 50) {
        await sleep(50)
        const now = typesWritten()
        if (now !== last) [last, still] = [now, 0]
    }
    return last
}

/**
 * Writes `text` to `file` and times its service, then waits the idle gap; `typesMs` is when TX's types were last
 * written after the write, as seen at the end of the gap (`null` when none was by then).
 */
async function edit(file, text, targets) {
    const wall = Date.now()
    const t0 = performance.now()
    fs.writeFileSync(path.join(root, file), text)
    const result = await until(t0, targets)
    if (gapMs > 0) await sleep(gapMs)
    const types = typesWritten()
    return { ...result, typesMs: types > wall ? types - wall : null }
}

try {
    for (const file of Object.keys(files).filter((name) =>
        name.startsWith('src/')
    ))
        await served(file)
    const startMs = performance.now() - started
    await settle()
    const next = devEdits(kind, files, caseName)
    const rows = []
    for (let n = 0; n < runs; n++) {
        const { file, text, targets } = next(n)
        rows.push(await edit(file, text, targets))
    }
    process.stdout.write(
        `${JSON.stringify({ startMs, case: caseName, gapMs, rows })}\n`
    )
} finally {
    await server.close()
}
