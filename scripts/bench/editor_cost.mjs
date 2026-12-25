/* oxlint-disable no-console -- a bench prints its numbers */
// The editor gate's requests timed, report-only (I14, M3-10; the gate itself is the type counts of
// packages/typegen/src/__tests__/editor_gate.test.ts). Each request runs in a fresh TS 6.0.2 language service, as the
// gate counts it, so the time is a cold request: program, checker and the request. tsgo's time is two `tsc` runs over
// the request's file, against the project's schema and against the floor. Prints p50 and p90 per request, and the
// machine load.
//
// node scripts/bench/editor_cost.mjs <project root> <facade .d.ts or .ts> [runs=7] [tokens]
//   <project root>: a prepared project (its `.tx/env.d.ts`; for `tokens`, the token entry's src/tokens.ts and
//   src/theme.ts). The facade is what `@tailwind-x/core` resolves to: `emit` for the declarations emitted from its
//   sources (what the gate measures), or a file (packages/core/dist/index.d.ts).
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const support = path.join(here, '../../packages/typegen/src/__tests__/support')
const editor = await import(path.join(support, 'editor.ts'))
const { facadeDeclarations } = await import(path.join(support, 'type_check.ts'))

const [root, facade, runsText = '7', tokens] = process.argv.slice(2)
if (root === undefined || facade === undefined) {
    console.error(
        'usage: editor_cost.mjs <project root> <facade> [runs] [tokens]'
    )
    process.exit(2)
}
const runs = Number(runsText)
const project = {
    root: path.resolve(root),
    paths: {
        '@tailwind-x/core': [
            facade === 'emit' ? facadeDeclarations() : path.resolve(facade),
        ],
    },
    binding: path.join(path.resolve(root), '.tx/env.d.ts'),
}
const requests = [
    ...editor.REFERENCE_REQUESTS,
    ...editor.BENCH_REQUESTS,
    ...(tokens === 'tokens' ? editor.TOKEN_REQUESTS : []),
]

const percentile = (values, p) => {
    const sorted = [...values].sort((left, right) => left - right)
    return sorted[
        Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
    ]
}
const time = (run) => {
    const started = performance.now()
    run()
    return performance.now() - started
}

console.log(
    `load ${os
        .loadavg()
        .map((value) => value.toFixed(2))
        .join(' ')}; ${runs} runs per request`
)
console.log(
    '| request | TS 6 p50 ms | TS 6 p90 ms | tsgo p50 ms | tsgo p90 ms |'
)
console.log('|---|---|---|---|---|')
for (const request of requests) {
    const ts6 = []
    const tsgo = []
    for (let run = 0; run < runs; run += 1) {
        ts6.push(time(() => editor.editorTypes(project, request)))
        tsgo.push(time(() => editor.tsgoTypes(project, request)))
    }
    console.log(
        `| ${request} | ${percentile(ts6, 50).toFixed(0)} | ${percentile(ts6, 90).toFixed(0)} | ${percentile(tsgo, 50).toFixed(0)} | ${percentile(tsgo, 90).toFixed(0)} |`
    )
}
console.log(
    `load ${os
        .loadavg()
        .map((value) => value.toFixed(2))
        .join(' ')}`
)
