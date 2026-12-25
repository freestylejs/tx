/* oxlint-disable no-console -- a bench prints its numbers */
// Dev edits through a warmed session : the bench's TX app (with its Token Contract), in a Session as a dev host
// drives it. A first session fills the knowledge store and is disposed. A second one, as a restarted dev server, runs
// `Session.start` → `build` → `commit` → `warm`, then each edit is a file write and `apply` (timed), followed by the
// host's between-edit work, untimed: `renderTypes` and `warm`. Medians of `runs` per edit kind, with the stages of the
// median edit and the load before and after.
// node --conditions=@tailwind-x/source scripts/bench/warm_edits.mjs <edge> [runs=5]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { EDGES, load, median, REPO } from './env.mjs'
import {
    CSS,
    EDIT_SHADES,
    FRAME,
    TARGETS,
    THEME as theme,
    writeApp,
} from './fixture.mjs'

const [edgeArg, runsArg] = process.argv.slice(2)
const edge = edgeArg ?? '4.3.5'
const runs = Number(runsArg ?? 5)
if (!EDGES.includes(edge))
    throw new Error(`edge ${edge}: one of ${EDGES.join(', ')}`)
const { Session } = await import(
    pathToFileURL(path.join(REPO, 'packages/session/src/session.ts')).href
)

const extra = (n) => `import { tx } from '@tailwind-x/core'
import { s07 } from '../styles/s07.js'

const extra = tx.style({ margin: 'm-${1 + n}', color: 'text-sky-${EDIT_SHADES[n % EDIT_SHADES.length]}' })
export const box = tx.className(s07.base, extra)
`

const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), `tx-warm-${edge}-`))
)
// The fixture holds the token contract, the theme and the token card (shared with run.mjs's token edit).
writeApp(root, 'tx', edge)
const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
}

const round = (ms) => Math.round(ms)
const stageLine = (stage) => {
    const notes = Object.entries(stage.notes)
        .map(([name, value]) => `${name} ${value}`)
        .join(', ')
    return `${stage.stage} ${round(stage.ms)}${notes ? ` (${notes})` : ''}`
}

async function started() {
    const t0 = performance.now()
    const session = await Session.start({ root, css: 'served' })
    const revision = await session.build()
    if (revision.diagnostics.length > 0)
        throw new Error(JSON.stringify(revision.diagnostics))
    await session.commit(revision)
    return { session, revision, ms: performance.now() - t0 }
}

const loadBefore = load()
// The store fill: a first build, as a dev server's very first start.
const first = await started()
await first.session.renderTypes()
await first.session.dispose()
// The restarted dev server: a stored build, then the warm-up the host runs after each commit.
const dev = await started()
const session = dev.session
const tw = performance.now()
await session.warm()
const warmMs = performance.now() - tw
await session.renderTypes()

/** One edit: write the files, apply the events (timed), then the host's between-edit work (untimed). */
async function edit(files, kind = 'change') {
    for (const [file, text] of Object.entries(files)) write(file, text)
    const t0 = performance.now()
    const revision = await session.apply(
        Object.keys(files).map((file) => ({
            file: path.join(root, file),
            kind,
        }))
    )
    const ms = performance.now() - t0
    if (revision.diagnostics.length > 0)
        throw new Error(JSON.stringify(revision.diagnostics))
    await session.renderTypes()
    await session.warm()
    return { ms, stages: revision.stages.map(stageLine) }
}

const sheetText = fs.readFileSync(path.join(root, TARGETS.sheet), 'utf8')
const cases = { text: [], class: [], token: [], structural: [], userTheme: [] }
try {
    for (let n = 0; n < runs; n++)
        cases.text.push(
            await edit({ [TARGETS.sheet]: `${sheetText}// edit ${n}\n` })
        )
    let sheet = sheetText
    let previous = TARGETS.sheetClass
    for (let n = 0; n < runs; n++) {
        const next = `bg-emerald-${EDIT_SHADES[n % EDIT_SHADES.length]}`
        sheet = sheet.replace(previous, next)
        previous = next
        cases.class.push(await edit({ [TARGETS.sheet]: sheet }))
    }
    for (let n = 0; n < runs; n++)
        cases.token.push(
            await edit({
                'src/theme/theme.ts': theme(`#2a5c${(0x10 + n).toString(16)}`),
            })
        )
    for (let n = 0; n < runs; n++)
        cases.structural.push(
            await edit({ [`src/ui/extra${n}.ts`]: extra(n) }, 'add')
        )
    for (let n = 0; n < runs; n++)
        cases.userTheme.push(
            await edit({
                [TARGETS.css]: CSS(`#3b6d${(0x10 + n).toString(16)}`, FRAME),
            })
        )
} finally {
    await session.dispose()
}
const loadAfter = load()

console.log(
    `## warmed dev edits, Tailwind ${edge}, median of ${runs}; load ${loadBefore} -> ${loadAfter}`
)
console.log(
    `first build ${round(first.ms)} ms; stored build (start+build+commit) ${round(dev.ms)} ms; warm ${round(warmMs)} ms`
)
console.log(
    `first build stages: ${first.revision.stages.map(stageLine).join('; ')}`
)
console.log(
    `stored build stages: ${dev.revision.stages.map(stageLine).join('; ')}`
)
const summary = {}
for (const [name, list] of Object.entries(cases)) {
    const mid = median(list.map((item) => item.ms))
    const at = list.find((item) => item.ms === mid)
    summary[name] = {
        medianMs: round(mid),
        all: list.map((item) => round(item.ms)),
    }
    console.log(
        `${name}: median ${round(mid)} ms (all ${summary[name].all.join(', ')})\n    ${at.stages.join('\n    ')}`
    )
}
console.log(
    JSON.stringify({
        edge,
        runs,
        loadBefore,
        loadAfter,
        firstMs: round(first.ms),
        storedMs: round(dev.ms),
        warmMs: round(warmMs),
        edits: summary,
    })
)
fs.rmSync(root, { recursive: true, force: true })
