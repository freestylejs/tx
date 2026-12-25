/* oxlint-disable no-console -- a bench prints its numbers */
// Paired-ratio bench (architecture §8): TX's Vite host against plain Vite + @tailwindcss/vite, on one edge,
// on this machine. Every case:
// - builds, each in a fresh process timed from spawn to exit: `first` (very first build: the store removed before each
//   TX run), `stored` (knowledge stored, a fresh process), `project` (knowledge stored, a new project: a copy of the
//   project in a new directory sharing no output, its store in node_modules/.cache/tailwind-x, as a
//   CI cache restores it);
// - dev edits, one dev server per case and app (dev_cases.mjs): text and class edits (`text`, `sheet`, `raw`) and
//   structural edits (`theme`, `utility`, `token`, `plugin`).
// Medians of `runs`. Each block records the load before and after; a block measured above load 8 is re-run, never
// averaged in (blocks.mjs). The apps are generated in a temporary directory.
// node scripts/bench/run.mjs <edge> [runs=5] [result.json] [--from=dist|source] [--cases=first,stored,project,text,...]
//   [--gap=<ms>]: the idle gap after each dev edit's update is served (default 2000, dev_cases.mjs; 0: back to back)
//   --from: TX's Vite host from the bundled facade (dist, the default: what a user installs; run `pnpm -r build`
//   first) or from the workspace sources (add --conditions=@tailwind-x/source to this command too).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { printReport } from './bench_report.mjs'
import { gated } from './blocks.mjs'
import { DEV_CASES, EDIT_GAP_MS } from './dev_cases.mjs'
import {
    benchFrom,
    EDGES,
    edgePackage,
    facadeDist,
    load,
    median,
    nodeFlags,
    viteDirectory,
} from './env.mjs'
import { classNamesOf, writeApp } from './fixture.mjs'

const BUILD_CASES = ['first', 'stored', 'project']
const flags = process.argv.slice(2).filter((arg) => arg.startsWith('--'))
const [edgeArg, runsArg, resultFile] = process.argv
    .slice(2)
    .filter((arg) => !arg.startsWith('--'))
const edge = edgeArg ?? '4.3.5'
const runs = Number(runsArg ?? 5)
const fromFlag = flags.find((arg) => arg.startsWith('--from='))
const casesFlag = flags.find((arg) => arg.startsWith('--cases='))
const gapFlag = flags.find((arg) => arg.startsWith('--gap='))
// The idle gap between dev edits (dev_cases.mjs EDIT_GAP_MS); `--gap=0` edits back to back.
const gapMs = gapFlag ? Number(gapFlag.slice('--gap='.length)) : EDIT_GAP_MS
if (!Number.isInteger(gapMs) || gapMs < 0)
    throw new Error(`--gap=${gapFlag}: a whole number of ms`)
const cases = casesFlag
    ? casesFlag.slice('--cases='.length).split(',')
    : [...BUILD_CASES, ...DEV_CASES]
for (const name of cases)
    if (![...BUILD_CASES, ...DEV_CASES].includes(name))
        throw new Error(
            `case ${name}: one of ${[...BUILD_CASES, ...DEV_CASES].join(', ')}`
        )
// The spawned builds and dev servers read it from the environment (env.mjs `benchFrom`).
if (fromFlag) process.env.TX_BENCH_FROM = fromFlag.slice('--from='.length)
const from = benchFrom()
const dist = from === 'dist' ? facadeDist() : null
if (!EDGES.includes(edge))
    throw new Error(`edge ${edge}: one of ${EDGES.join(', ')}`)
const here = path.dirname(fileURLToPath(import.meta.url))
const versionOf = (directory) =>
    JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'))
        .version
const log = (line) => console.error(line)

const base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), `tx-bench-${edge}-`))
)
const roots = {}
for (const kind of ['tx', 'plain'])
    for (const use of ['build', 'dev']) {
        const root = path.join(base, `${kind}-${use}`)
        fs.mkdirSync(root)
        writeApp(root, kind, edge)
        roots[`${kind}-${use}`] = root
    }
const outDir = (kind) => path.join(base, `out-${kind}`)
const STORE = 'node_modules/.cache/tailwind-x'

/** Runs a node script in a fresh process; its wall time from spawn to exit, and its JSON line. */
function node(args, timeout = 300_000) {
    const t0 = performance.now()
    const stdout = execFileSync(process.execPath, args, {
        encoding: 'utf8',
        timeout,
        stdio: ['ignore', 'pipe', 'inherit'],
    })
    const wallMs = performance.now() - t0
    const line = stdout.trim().split('\n').at(-1)
    return { wallMs, ...(line ? JSON.parse(line) : {}) }
}
const build = (kind, root = roots[`${kind}-build`], out = outDir(kind)) =>
    node([
        ...nodeFlags(),
        path.join(here, 'build_once.mjs'),
        kind,
        edge,
        root,
        out,
    ])
const forget = () => {
    for (const name of [STORE, '.tx'])
        fs.rmSync(path.join(roots['tx-build'], name), {
            recursive: true,
            force: true,
        })
}

let copies = 0
/** A new project: the build app copied to a new directory without its output (`.tx`); TX's store comes along. */
function newProject(kind) {
    const source = roots[`${kind}-build`]
    if (kind === 'tx' && !fs.existsSync(path.join(source, STORE)))
        throw new Error(`no stored knowledge in ${source}/${STORE}`)
    const root = path.join(base, `project-${kind}-${copies++}`)
    fs.cpSync(source, root, {
        recursive: true,
        verbatimSymlinks: true,
        filter: (file) => path.relative(source, file) !== '.tx',
    })
    return root
}

/** A build block: `runs` builds, TX and plain alternating; `prepare(kind)` gives the root to build (default: the app). */
function buildBlock(name, prepare) {
    return gated(
        name,
        () => {
            const rows = { tx: [], plain: [] }
            for (let n = 0; n < runs; n++)
                for (const kind of ['tx', 'plain']) {
                    const root = prepare?.(kind)
                    rows[kind].push(
                        root === undefined
                            ? build(kind)
                            : build(kind, root, `${root}-out`)
                    )
                    if (root !== undefined) {
                        fs.rmSync(root, { recursive: true, force: true })
                        fs.rmSync(`${root}-out`, {
                            recursive: true,
                            force: true,
                        })
                    }
                }
            const result = { runs: rows }
            for (const field of ['wallMs', 'loadMs', 'buildMs'])
                result[field] = Object.fromEntries(
                    ['tx', 'plain'].map((kind) => [
                        kind,
                        median(rows[kind].map((row) => row[field])),
                    ])
                )
            return result
        },
        { log }
    )
}

/**
 * One app's dev server for case `name`. TX failing to serve an edit ends the bench; plain Tailwind failing is recorded
 * in its place (`failed`: its exit, no rows; dev_once's reason is in the log), so TX's rows stand for a case plain
 * Tailwind cannot serve (back-to-back plugin edits: it keeps serving the previous plugin's output).
 */
function devSide(kind, name) {
    const run = () =>
        node(
            [
                ...nodeFlags(),
                path.join(here, 'dev_once.mjs'),
                kind,
                edge,
                roots[`${kind}-dev`],
                String(runs),
                name,
                String(gapMs),
            ],
            900_000
        )
    if (kind === 'tx') return run()
    try {
        return run()
    } catch (error) {
        log(
            `[bench] dev ${name}: plain Tailwind failed (${error.message.split('\n')[0]})`
        )
        return { failed: `exit ${error.status ?? error.signal}`, rows: [] }
    }
}

/**
 * The TX dev app's store and types as a dev block finds them; the function it returns puts them back. A case's edits
 * write the same files on every attempt, so a re-run (blocks.mjs) must not find the knowledge its rejected attempt
 * stored: every attempt starts from the store the first one started from.
 */
function keptDevState() {
    const root = roots['tx-dev']
    const kept = path.join(base, 'tx-dev-kept')
    fs.rmSync(kept, { recursive: true, force: true })
    for (const name of [STORE, '.tx'])
        if (fs.existsSync(path.join(root, name)))
            fs.cpSync(path.join(root, name), path.join(kept, name), {
                recursive: true,
            })
    return () => {
        for (const name of [STORE, '.tx']) {
            fs.rmSync(path.join(root, name), { recursive: true, force: true })
            if (fs.existsSync(path.join(kept, name)))
                fs.cpSync(path.join(kept, name), path.join(root, name), {
                    recursive: true,
                })
        }
    }
}

/** A dev block: one dev server per app for case `name`, `runs` edits each; every attempt from the same store. */
function devBlock(name) {
    const restore = keptDevState()
    return gated(
        `dev ${name}`,
        () => {
            restore()
            return {
                gapMs,
                tx: devSide('tx', name),
                plain: devSide('plain', name),
            }
        },
        { log }
    )
}

const startup = {
    loadBefore: load(),
    ms: median(Array.from({ length: 5 }, () => node(['-e', '0']).wallMs)),
}
log(`[bench] ${edge}: apps in ${base}; warming up; cases ${cases.join(', ')}`)
forget()
build('tx')
build('plain')

const builds = {}
if (cases.includes('first')) {
    log('[bench] very first build (the store removed before each TX run)')
    builds.first = buildBlock('very first build', (kind) => {
        if (kind === 'tx') forget()
        return undefined
    })
}
if (cases.includes('stored')) {
    log('[bench] knowledge stored, a fresh process')
    builds.stored = buildBlock('knowledge stored: fresh process', null)
}
if (cases.includes('project')) {
    log('[bench] knowledge stored, a new project')
    // The store of the app as the stored builds left it.
    build('tx')
    builds.project = buildBlock('knowledge stored: new project', newProject)
}

const cssOf = (kind) => {
    const assets = path.join(outDir(kind), 'assets')
    return fs
        .readdirSync(assets)
        .filter((name) => name.endsWith('.css'))
        .map((name) => fs.readFileSync(path.join(assets, name), 'utf8'))
        .join('\n')
}
const txClasses = classNamesOf(cssOf('tx'))
const plainClasses = classNamesOf(cssOf('plain'))
const classes = {
    tx: txClasses.size,
    plain: plainClasses.size,
    onlyTx: [...txClasses].filter((name) => !plainClasses.has(name)).sort(),
    onlyPlain: [...plainClasses].filter((name) => !txClasses.has(name)).sort(),
}

const dev = {}
for (const name of DEV_CASES.filter((item) => cases.includes(item))) {
    log(`[bench] dev ${name}`)
    dev[name] = devBlock(name)
}

const versions = {
    node: process.version,
    vite: versionOf(viteDirectory()),
    tailwindcss: versionOf(edgePackage(edge, 'tailwindcss')),
    tailwindcssVite: versionOf(edgePackage(edge, '@tailwindcss/vite')),
    tailwindcssNode: versionOf(
        fs.realpathSync(
            path.join(edgePackage(edge, '@tailwindcss/vite'), '../node')
        )
    ),
}
const result = {
    edge,
    runs,
    from,
    dist,
    cases,
    gapMs,
    machine: {
        host: os.hostname(),
        cpus: os.cpus().length,
        cpu: os.cpus()[0]?.model,
    },
    versions,
    startup,
    builds,
    classes,
    dev,
}
const out = resultFile ?? path.join(base, 'result.json')
fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
printReport(result)
console.log(`result: ${out}`)
if (resultFile) fs.rmSync(base, { recursive: true, force: true })
