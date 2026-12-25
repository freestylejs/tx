// Audits what a user installs: the dependencies of the published packages, resolved fresh from the registry. The
// workspace's own audit would also report the old Tailwind releases the test edges pin and the private apps.
//   node scripts/audit-published.mjs
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PUBLISHED } from './packed/tarballs.mjs'

const repository = fileURLToPath(new URL('..', import.meta.url))
const own = new Set(PUBLISHED.map(({ name }) => name))
const dependencies = Object.fromEntries(
    PUBLISHED.flatMap(({ dir }) =>
        Object.entries(
            JSON.parse(
                readFileSync(path.join(repository, dir, 'package.json'), 'utf8')
            ).dependencies ?? {}
        )
    ).filter(([name]) => !own.has(name))
)

const work = mkdtempSync(path.join(tmpdir(), 'tx-audit-'))
const npm = (...argv) =>
    spawnSync('npm', argv, { cwd: work, stdio: 'inherit' }).status ?? 1
try {
    writeFileSync(
        path.join(work, 'package.json'),
        JSON.stringify({ name: 'tx-audit', private: true, dependencies })
    )
    process.exitCode =
        npm('install', '--package-lock-only', '--ignore-scripts') ||
        npm('audit', '--audit-level=high')
} finally {
    rmSync(work, { recursive: true, force: true })
}
