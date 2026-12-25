/* oxlint-disable no-console -- a bench prints its numbers */
// Where a structural edit's time goes: the bench's TX app in a Session, as the Vite host drives it (apply the file
// event, then render the types after the commit), with the revision's stage lines and the children's own times.
// node --conditions=@tailwind-x/source scripts/bench/structural_stages.mjs <edge> [edits=3] [--in-process]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { EDGES, load, REPO } from './env.mjs'
import { BRAND, CSS, FRAME, TARGETS, writeApp } from './fixture.mjs'

const args = process.argv.slice(2)
// `--in-process`: the host's service runs in this process (scripts/bench/in_process_host.mjs), for one CPU profile.
const inProcess = args.includes('--in-process')
const [edgeArg, editsArg] = args.filter((arg) => !arg.startsWith('--'))
const edge = edgeArg ?? '4.3.5'
const edits = Number(editsArg ?? 3)
if (!EDGES.includes(edge))
    throw new Error(`edge ${edge}: one of ${EDGES.join(', ')}`)
const { Session } = await import(
    pathToFileURL(path.join(REPO, 'packages/session/src/session.ts')).href
)

const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), `tx-stages-${edge}-`))
)
writeApp(root, 'tx', edge)
const css = path.join(root, TARGETS.css)
const round = (ms) => Math.round(ms)
const lines = (revision) =>
    revision.stages.map((stage) => {
        const notes = Object.entries(stage.notes)
            .map(([name, value]) => `${name} ${value}`)
            .join(', ')
        return `    ${stage.stage.padEnd(24)} ${String(round(stage.ms)).padStart(6)} ms${notes ? `  (${notes})` : ''}`
    })

/** One step: the file event's revision (applied and committed), then the types after it. */
async function step(session, label, changes) {
    const t0 = performance.now()
    const revision = await session.apply(changes)
    const applied = performance.now() - t0
    await session.renderTypes()
    const typed = performance.now() - t0 - applied
    console.log(
        `\n${label}: apply ${round(applied)} ms (stages sum ${round(revision.wallMs)}), then types ${round(typed)} ms`
    )
    for (const line of lines(revision)) console.log(line)
}

console.log(`Tailwind ${edge}, load ${load()}`)
const t0 = performance.now()
const host = inProcess
    ? new (await import('./in_process_host.mjs')).InProcessHost()
    : undefined
const session = await Session.start({ root, css: 'served', host })
console.log(`Session.start ${round(performance.now() - t0)} ms (empty store)`)
try {
    await step(session, 'first revision', [])
    for (let n = 0; n < edits; n++) {
        fs.writeFileSync(css, CSS(`#3b6d${(0x10 + n).toString(16)}`, FRAME))
        await step(session, `@theme edit ${n + 1}`, [
            { file: css, kind: 'change' },
        ])
    }
    for (let n = 0; n < edits; n++) {
        fs.writeFileSync(css, CSS(BRAND, `${21 + n}px`))
        await step(session, `@utility edit ${n + 1}`, [
            { file: css, kind: 'change' },
        ])
    }
    const sheet = path.join(root, TARGETS.sheet)
    fs.writeFileSync(
        sheet,
        fs
            .readFileSync(sheet, 'utf8')
            .replace(TARGETS.sheetClass, 'bg-lime-300')
    )
    await step(session, 'class edit (for contrast)', [
        { file: sheet, kind: 'change' },
    ])
    console.log(`\nload ${load()}`)
} finally {
    await session.dispose()
    fs.rmSync(root, { recursive: true, force: true })
}
