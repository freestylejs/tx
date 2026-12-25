// One-time npm setup for releases from `.github/workflows/release.yml` (docs/contributing/releasing.md). npm trusts a workflow only
// for a package that exists, so a published package the registry does not have first gets an empty `0.0.0` placeholder;
// then the workflow becomes its trusted publisher. npm drops a trusted publisher that has not published within 2 days,
// so release right after.
//   npm login && node scripts/bootstrap-npm.mjs           prints the commands
//   npm login && node scripts/bootstrap-npm.mjs --apply   runs them; npm asks for two-factor authentication
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PUBLISHED } from './packed/tarballs.mjs'

const REPOSITORY = 'freestylejs/tx'
const WORKFLOW = 'release.yml'
const ENVIRONMENT = 'npm'

const apply = process.argv.includes('--apply')

/** Whether the registry has `name`; any answer but "found" and "not found" stops the setup. */
async function exists(name) {
    const { status } = await fetch(
        `https://registry.npmjs.org/${name.replace('/', '%2f')}`
    )
    if (status !== 200 && status !== 404)
        throw new Error(`the registry answered ${status} for ${name}`)
    return status === 200
}

function npm(cwd, ...argv) {
    process.stdout.write(`npm ${argv.join(' ')}\n`)
    if (!apply) return
    const { status } = spawnSync('npm', argv, { cwd, stdio: 'inherit' })
    if (status !== 0) throw new Error(`npm ${argv[0]} failed`)
}

for (const { name } of PUBLISHED) {
    const work = mkdtempSync(path.join(tmpdir(), 'tx-npm-'))
    try {
        if (!(await exists(name))) {
            writeFileSync(
                path.join(work, 'package.json'),
                JSON.stringify({
                    name,
                    version: '0.0.0',
                    description: 'Placeholder: CI publishes the first release',
                    license: 'MIT',
                    repository: {
                        type: 'git',
                        url: `git+https://github.com/${REPOSITORY}.git`,
                    },
                })
            )
            npm(work, 'publish', '--access', 'public')
        }
        npm(
            work,
            'trust',
            'github',
            name,
            '--file',
            WORKFLOW,
            '--repo',
            REPOSITORY,
            '--env',
            ENVIRONMENT,
            '--allow-publish',
            '--yes'
        )
    } finally {
        rmSync(work, { recursive: true, force: true })
    }
}
