// Checks the promise ledger (`packages/testkit/src/obligations.ts`) against the reports of a test run.
//
//   node scripts/check-obligations.mjs <report.json>...
//
// Each report is Vitest's JSON reporter's; several are read as one run (shards, tiers). Prints one line per witness that
// did not run or did not pass, and exits 1 for any.
import { readFileSync } from 'node:fs'
import { OBLIGATIONS, unproven } from '../packages/testkit/src/obligations.ts'

const reports = process.argv.slice(2)
if (reports.length === 0) {
    process.stderr.write(
        'usage: node scripts/check-obligations.mjs <report.json>...\n'
    )
    process.exit(2)
}

const outcomes = reports.flatMap((report) =>
    JSON.parse(readFileSync(report, 'utf8')).testResults.flatMap((file) =>
        file.assertionResults.map(({ fullName, status }) => ({
            file: file.name,
            name: fullName,
            status,
        }))
    )
)
const missing = unproven(OBLIGATIONS, outcomes)
for (const line of missing) process.stdout.write(`${line}\n`)
process.stdout.write(
    `${OBLIGATIONS.length} promises, ${outcomes.length} tests: ${missing.length === 0 ? 'every witness passed' : `${missing.length} witnesses without proof`}\n`
)
process.exitCode = missing.length === 0 ? 0 : 1
