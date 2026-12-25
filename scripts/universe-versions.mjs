// Prints, as a JSON array, the Tailwind releases the universe canary checks: those no run has passed on yet, the newest
// patch of every 4.x minor and the releases `packages/testkit/edges` pins. Asks the npm registry.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CHECKED_TAILWIND } from '../packages/testkit/src/checked_tailwind.ts'
import {
    publishedVersions,
    versionsToCheck,
} from '../packages/testkit/src/tailwind_versions.ts'

const EDGES = fileURLToPath(
    new URL('../packages/testkit/edges', import.meta.url)
)

const published = publishedVersions(
    JSON.parse(
        execFileSync('npm', ['view', 'tailwindcss', 'versions', '--json'], {
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
        })
    )
)
const pinned = readdirSync(EDGES)
    .filter((name) => /^tw-4\.\d+\.\d+$/u.test(name))
    .map((name) => name.slice('tw-'.length))
const versions = versionsToCheck(published, {
    checked: CHECKED_TAILWIND,
    pinned,
})
process.stdout.write(`${JSON.stringify(versions)}\n`)
