/* oxlint-disable no-console -- a measurement script prints its numbers */
// Session.start + first build on an edge: cold (empty store), stored Level 1 hit, and --no-cache; then the stored read
// in a fresh process with and without schema validation.
// node --conditions=@tailwind-x/source packages/session/scripts/measure_level_one_store.ts 4.3.5 [runs=3]
import { execFileSync, execSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Session } from '../src/session.ts'
import {
    STORE_DIRECTORY,
    type StoreMode,
} from '../src/store/knowledge_store.ts'

const edge = process.argv[2] ?? '4.3.5'
const runs = Number(process.argv[3] ?? 3)
const here = path.dirname(fileURLToPath(import.meta.url))
const edgeModules = path.resolve(
    here,
    `../../testkit/edges/tw-${edge}/node_modules`
)
const load = () =>
    execSync('uptime')
        .toString()
        .trim()
        .replace(/.*load average: /u, '')
const median = (values: readonly number[]) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ??
    Number.NaN

function project(): string {
    const root = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'tx-store-'))
    )
    const files: Record<string, string> = {
        'tx.config.ts':
            "export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'] } } }\n",
        'src/styles.css': '@import "tailwindcss";\n',
        'src/button.ts':
            "import { tx } from '@tailwind-x/core'\nexport const s = tx.create({ base: { padding: 'p-4', color: 'text-red-500' } })\nexport const out = tx.className(s.base)\n",
    }
    for (const [name, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
        fs.writeFileSync(path.join(root, name), text)
    }
    for (const name of ['tailwindcss', '@tailwindcss/oxide']) {
        const link = path.join(root, 'node_modules', name)
        fs.mkdirSync(path.dirname(link), { recursive: true })
        fs.symlinkSync(
            fs.realpathSync(path.join(edgeModules, name)),
            link,
            'dir'
        )
    }
    return root
}

async function startAndBuild(root: string, store: StoreMode) {
    const started = performance.now()
    const session = await Session.start({ root, store, css: 'served' })
    try {
        const revision = await session.build()
        const wallMs = performance.now() - started
        const knowledge = revision.stages.find((stage) =>
            stage.stage.endsWith(': knowledge')
        )
        return {
            wallMs,
            levelOne: knowledge?.notes['level 1'],
            knowledgeMs: knowledge?.ms ?? 0,
            stages: revision.stages,
        }
    } finally {
        await session.dispose()
    }
}

const loadBefore = load()
const rows: Record<
    string,
    {
        wall: number[]
        knowledge: number[]
        levelOne: unknown
        stages: Map<string, number[]>
    }
> = {}
const add = (name: string, run: Awaited<ReturnType<typeof startAndBuild>>) => {
    rows[name] ??= {
        wall: [],
        knowledge: [],
        levelOne: run.levelOne,
        stages: new Map(),
    }
    rows[name].wall.push(run.wallMs)
    for (const stage of run.stages) {
        const list = rows[name].stages.get(stage.stage) ?? []
        list.push(stage.ms)
        rows[name].stages.set(stage.stage, list)
    }
    rows[name].knowledge.push(run.knowledgeMs)
}
let record = ''
for (let run = 0; run < runs; run += 1) {
    const root = project()
    add(
        'cold (read-write, empty store)',
        await startAndBuild(root, 'read-write')
    )
    add('stored hit (read-write)', await startAndBuild(root, 'read-write'))
    add('--no-cache (bypass)', await startAndBuild(root, 'bypass'))
    const directory = path.join(root, STORE_DIRECTORY)
    const name = fs
        .readdirSync(directory)
        .find((file) => file.startsWith('tx-level-one.'))!
    record = path.join(os.tmpdir(), `tx-level-one-${edge}.record`)
    fs.copyFileSync(path.join(directory, name), record)
    fs.rmSync(root, { recursive: true, force: true })
}
const key = fs.readFileSync(record, 'utf8').slice(0, 200).split(' ')[2]!
const reader = path.resolve(
    here,
    '../../tailwind/scripts/measure_stored_read.ts'
)
const reads: Record<string, Record<string, number>[]> = { true: [], false: [] }
for (let run = 0; run < runs; run += 1)
    for (const validate of ['true', 'false'])
        reads[validate]!.push(
            JSON.parse(
                execFileSync(process.execPath, [
                    '--conditions=@tailwind-x/source',
                    reader,
                    record,
                    key,
                    validate,
                ]).toString()
            ) as Record<string, number>
        )

console.log(`## ${edge}: Session.start + first build (${runs} runs, median ms)`)
console.log('| run | Level 1 | wall | knowledge stage |')
console.log('|---|---|---:|---:|')
for (const [name, row] of Object.entries(rows))
    console.log(
        `| ${name} | ${String(row.levelOne)} | ${Math.round(median(row.wall))} | ${Math.round(median(row.knowledge))} |`
    )
for (const [name, row] of Object.entries(rows))
    console.log(
        `- ${name}: ${[...row.stages].map(([stage, ms]) => `${stage} ${Math.round(median(ms))}`).join(', ')}`
    )
console.log(`\nrecord: ${(fs.statSync(record).size / 1e6).toFixed(2)} MB`)
for (const validate of ['true', 'false']) {
    const values = reads[validate]!
    const pick = (field: string) =>
        Math.round(median(values.map((entry) => entry[field]!)))
    console.log(
        `- stored read, validate ${validate}: decode ${pick('decodeMs')} + knowledge ${pick('knowledgeMs')} = ${pick('totalMs')} ms`
    )
}
console.log(`\nload before: ${loadBefore}; after: ${load()}`)
