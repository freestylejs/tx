// The packed-consumer matrix (architecture §5, I16): pack the two published packages (`@tailwind-x/core` and
// `@tailwind-x/runtime`), then, from those tarballs, run what users run on npm, pnpm and Bun (`scripts/packed/*`):
// - `steps`: one fresh consumer per manager through `tx version`, the ESM entry, `tx build` and `vite build`, `tx
//   prepare` and `tsc`, a library's emitted declarations, `@tailwind-x/core/session`, webpack, PostCSS and Next, the
//   CLI, ESLint and the page in Chromium;
// - `guard`: no packed manifest declares an install hook;
// - consumer cases 1-3 (create-vite + `tx init` + `tsc -b && vite build`, per manager), 4 (fresh clone; npm, pnpm), 5
//   (Docker layers), 6 (`--omit=dev`), 7 (Next.js), 8 (dev server first), 10 (bare directory), and T5.2 (Tailwind
//   only transitive under pnpm);
// - `library`: per manager, a consumer on Tailwind 4.3.5 and one on 4.0.0, each running `scripts/verify-library.mjs`
//   (a library packaged by the consumer's own `tx`, installed as a tarball, consumed by a linked and a TX-free app;
//   `scripts/packed/library.mjs`). A missing or failing check fails the case.
// - `examples`: per manager, the three example apps of `examples/` (design system, dashboard, React showcase), each
//   copied out of the workspace and installed from the tarballs: `tx package` and the declarations, `tx prepare` and
//   `tsc`, `vite build` with no TX diagnostic and no uncompiled authoring call, and every built page in Chromium with
//   no error and its example's own tokens (`scripts/packed/examples.mjs`).
//
// Usage, after `pnpm turbo run build --filter "@tailwind-x/core..." --force`:
//   node scripts/verify-package.mjs [npm] [pnpm] [bun] [--cases=steps,guard,1,...] [--work=<dir>] [--repack]
//   node scripts/verify-package.mjs --report --work=<dir>
// Without managers: npm, pnpm, and Bun when it is installed. Without `--cases`: every case. With `--work`, the
// tarballs, consumers and results stay there, so a long matrix can run in parts (cases 4-6 and 8 reuse the passing
// consumer of cases 1-2). Exits 1 when a case fails.
import {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    bareCase,
    guardCase,
    nextCase,
    transitiveCase,
} from './packed/cases_hosts.mjs'
import {
    cloneCase,
    devCase,
    dockerCase,
    omitDevCase,
    viteCase,
} from './packed/cases_vite.mjs'
import { examplesCase } from './packed/examples.mjs'
import { libraryCase } from './packed/library.mjs'
import { MANAGER_IDS, managerOf } from './packed/managers.mjs'
import { CaseRecord } from './packed/shell.mjs'
import { PackedSteps, stepsOf } from './packed/steps.mjs'
import { facadeVersion, packTarballs } from './packed/tarballs.mjs'

const repository = fileURLToPath(new URL('..', import.meta.url))

/** The packed-library check (`PackedLibraryCheck`), loaded by the `library` case; its checks are its own. */
const LIBRARY_GATE = path.join(repository, 'scripts/verify-library.mjs')

/** Which managers each case runs on, in run order. */
const CASES = [
    { id: 'guard', managers: ['all'] },
    { id: 'steps', managers: MANAGER_IDS },
    { id: '1', managers: ['npm'] },
    { id: '2', managers: ['pnpm'] },
    { id: '3', managers: ['bun'] },
    { id: '4', managers: ['npm', 'pnpm'] },
    { id: '5', managers: ['npm'] },
    { id: '6', managers: ['npm'] },
    { id: '7', managers: ['npm'] },
    { id: '8', managers: ['npm'] },
    { id: '10', managers: ['npm'] },
    { id: 'T5.2', managers: ['pnpm'] },
    { id: 'library', managers: MANAGER_IDS },
    { id: 'examples', managers: MANAGER_IDS },
]

function parse(argv) {
    const options = {
        managers: [],
        cases: null,
        work: null,
        repack: false,
        report: false,
    }
    for (const arg of argv) {
        if (MANAGER_IDS.includes(arg)) options.managers.push(arg)
        else if (arg.startsWith('--cases='))
            options.cases = arg.slice('--cases='.length).split(',')
        else if (arg.startsWith('--work='))
            options.work = path.resolve(arg.slice('--work='.length))
        else if (arg === '--repack') options.repack = true
        else if (arg === '--report') options.report = true
        else throw new Error(`unknown argument ${arg}`)
    }
    return options
}

/** A result's place in the table: case order, then manager order. */
const order = (row) =>
    CASES.findIndex((item) => item.id === row.case) * 10 +
    MANAGER_IDS.indexOf(row.manager)

/** The results kept in `<work>/results` as a Markdown table, one row per manager and case. */
function report(work) {
    const dir = path.join(work, 'results')
    const rows = readdirSync(dir)
        .filter((file) => file.endsWith('.json'))
        .map((file) => JSON.parse(readFileSync(path.join(dir, file), 'utf8')))
    rows.sort((left, right) => order(left) - order(right))
    const lines = [
        '| Case | Manager | Result | Time | Steps |',
        '|---|---|---|---|---|',
    ]
    for (const row of rows) {
        const failed = row.steps.filter((step) => !step.ok)
        lines.push(
            `| ${row.case} ${row.title} | ${row.manager} | ${row.ok ? 'PASS' : 'FAIL'} | ${Math.round(row.ms / 1000)} s | ${row.steps.length} steps${failed.length ? `; failed: ${failed.map((step) => step.label).join('; ')}` : ''}${row.notes.length ? `; ${row.notes.join('; ')}` : ''} |`
        )
    }
    process.stdout.write(`${lines.join('\n')}\n`)
}

class Matrix {
    constructor(work, tarballs) {
        this.work = work
        this.tarballs = tarballs
        this.failed = 0
        mkdirSync(path.join(work, 'results'), { recursive: true })
    }

    record(manager, id, title) {
        return new CaseRecord(manager, id, title)
    }

    /** Keeps a finished case: its JSON in `<work>/results`, a RESULT line, and its failed steps. */
    save(record) {
        const file = path.join(
            this.work,
            'results',
            `${record.manager}-${record.id}.json`
        )
        writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`)
        const data = record.toJSON()
        process.stdout.write(
            `RESULT ${data.manager} ${data.case} ${data.ok ? 'PASS' : 'FAIL'} ${Math.round(data.ms / 1000)}s ${data.title}\n`
        )
        for (const step of data.steps.filter((item) => !item.ok))
            process.stdout.write(
                `  FAILED ${step.label}${step.command ? ` (${step.command}, exit ${step.code})` : ''}\n${step.lines.map((line) => `    ${line}`).join('\n')}\n`
            )
        if (!data.ok) this.failed += 1
        return record
    }

    /** The consumer's TypeScript: the version the repository pins. */
    get typescript() {
        return JSON.parse(
            readFileSync(path.join(repository, 'package.json'), 'utf8')
        ).devDependencies.typescript
    }

    /** The existing steps over one fresh consumer; a failed step ends the run (the later steps build on it). */
    async steps(pm, expected) {
        const record = this.record(
            pm.id,
            'steps',
            `${pm.id}: the packed-consumer steps`
        )
        const dir = path.join(this.work, 'cases', `${pm.id}-steps`)
        rmSync(dir, { recursive: true, force: true })
        const steps = new PackedSteps(pm, this.tarballs, dir)
        steps.create(this.typescript)
        for (const [name, step] of stepsOf(steps, expected))
            if (!(await record.checkAsync(name, step))) break
        return record
    }
}

async function run(options) {
    const work = options.work ?? mkdtempSync(path.join(tmpdir(), 'tx-packed-'))
    const managers =
        options.managers.length > 0
            ? options.managers
            : MANAGER_IDS.filter((id) => {
                  const found = managerOf(id) !== null
                  if (!found)
                      process.stdout.write(
                          `NOTICE ${id} is not installed; its cases are skipped (set TX_BUN)\n`
                      )
                  return found
              })
    const wanted = (id) => options.cases === null || options.cases.includes(id)
    const matrix = new Matrix(
        work,
        packTarballs(repository, work, { repack: options.repack })
    )
    const expected = facadeVersion(repository)
    try {
        for (const item of CASES) {
            if (!wanted(item.id)) continue
            if (item.id === 'guard') {
                matrix.save(guardCase(matrix))
                continue
            }
            for (const id of item.managers.filter((manager) =>
                managers.includes(manager)
            )) {
                const pm = managerOf(id)
                if (pm === null) {
                    const record = matrix.record(
                        id,
                        item.id,
                        `${id}: not installed`
                    )
                    record.fail(
                        `${id} binary`,
                        'not found: set TX_BUN or install it in ~/.local/opt/bun'
                    )
                    matrix.save(record)
                    continue
                }
                const runCase = {
                    steps: () => matrix.steps(pm, expected),
                    1: () => viteCase(matrix, pm),
                    2: () => viteCase(matrix, pm),
                    3: () => viteCase(matrix, pm),
                    4: () => cloneCase(matrix, pm),
                    5: () => dockerCase(matrix, pm),
                    6: () => omitDevCase(matrix, pm),
                    7: () => nextCase(matrix, pm),
                    8: () => devCase(matrix, pm),
                    10: () => bareCase(matrix, pm),
                    'T5.2': () => transitiveCase(matrix, pm),
                    library: () =>
                        libraryCase(
                            matrix,
                            pm,
                            LIBRARY_GATE,
                            matrix.typescript
                        ),
                    examples: () => examplesCase(matrix, pm),
                }[item.id]
                matrix.save(await runCase())
            }
        }
    } finally {
        if (options.work === null)
            rmSync(work, { recursive: true, force: true })
    }
    process.stdout.write(
        `${matrix.failed === 0 ? 'ALL PASS' : `${matrix.failed} FAILED`} (results in ${work}/results)\n`
    )
    return matrix.failed === 0 ? 0 : 1
}

const options = parse(process.argv.slice(2))
if (options.report) {
    if (options.work === null) throw new Error('--report needs --work=<dir>')
    report(options.work)
} else process.exitCode = await run(options)
