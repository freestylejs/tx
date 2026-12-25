// The package managers of the packed matrix (architecture I16): npm, pnpm and Bun, each as a user runs it.
// `tx` always runs on Node (its bin is `#!/usr/bin/env node`); no Bun-runtime run is claimed.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

/** Bun: `TX_BUN`, else `bun` on PATH, else the user-space install `npm install --prefix ~/.local/opt/bun bun`. */
export function bunBinary() {
    if (process.env.TX_BUN) return process.env.TX_BUN
    const found = spawnSync('bun', ['--version'], { encoding: 'utf8' })
    if (found.status === 0) return 'bun'
    const local = path.join(homedir(), '.local/opt/bun/node_modules/.bin/bun')
    return existsSync(local) ? local : null
}

const json = (file) => JSON.parse(readFileSync(file, 'utf8'))

/**
 * The packages are not on the registry: a consumer installs the tarballs as file dependencies, and the facade's own
 * dependency on `@tailwind-x/runtime` is overridden to its tarball the way each manager reads overrides. npm takes
 * `"$@tailwind-x/runtime"` (the project's own direct dependency: a second spelling of the same file is EOVERRIDE);
 * Bun takes the file in `package.json`; pnpm 10 takes it in `pnpm-workspace.yaml`.
 */
function overrideRuntime(managerId, dir, tarballs) {
    const runtime = `file:${tarballs['@tailwind-x/runtime']}`
    if (managerId === 'pnpm') {
        const file = path.join(dir, 'pnpm-workspace.yaml')
        const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
        if (!text.includes("'@tailwind-x/runtime'"))
            writeFileSync(
                file,
                `${text}${text && !text.endsWith('\n') ? '\n' : ''}overrides:\n  '@tailwind-x/runtime': '${runtime}'\n`
            )
        return
    }
    const file = path.join(dir, 'package.json')
    const manifest = json(file)
    const direct =
        manifest.dependencies?.['@tailwind-x/runtime'] ??
        manifest.devDependencies?.['@tailwind-x/runtime']
    manifest.overrides = {
        ...manifest.overrides,
        '@tailwind-x/runtime':
            managerId === 'npm' && direct !== undefined
                ? '$@tailwind-x/runtime'
                : runtime,
    }
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
}

function manager(id, binary) {
    const own = (...argv) => [binary, ...argv]
    const table = {
        npm: {
            install: own('install'),
            ci: own('ci'),
            add: (packages) => own('install', ...packages),
            addDev: (packages) => own('install', '-D', ...packages),
            exec: (...argv) => ['npx', '--no-install', ...argv],
            run: (script) => own('run', script),
            create: (name) =>
                own(
                    'create',
                    'vite@latest',
                    name,
                    '--',
                    '--template',
                    'react-ts',
                    '--no-interactive'
                ),
            lock: 'package-lock.json',
        },
        pnpm: {
            install: own('install', '--no-frozen-lockfile'),
            ci: own('install', '--frozen-lockfile'),
            add: (packages) => own('add', ...packages),
            addDev: (packages) => own('add', '-D', ...packages),
            exec: (...argv) => own('exec', ...argv),
            run: (script) => own('run', script),
            create: (name) =>
                own(
                    'create',
                    'vite',
                    name,
                    '--template',
                    'react-ts',
                    '--no-interactive'
                ),
            lock: 'pnpm-lock.yaml',
        },
        bun: {
            install: own('install'),
            ci: own('install', '--frozen-lockfile'),
            add: (packages) => own('add', ...packages),
            addDev: (packages) => own('add', '-d', ...packages),
            exec: (...argv) => own('run', ...argv),
            run: (script) => own('run', script),
            create: (name) =>
                own(
                    'create',
                    'vite@latest',
                    name,
                    '--template',
                    'react-ts',
                    '--no-interactive'
                ),
            lock: 'bun.lock',
        },
    }[id]
    return {
        id,
        binary,
        ...table,
        overrideRuntime: (dir, tarballs) => overrideRuntime(id, dir, tarballs),
    }
}

/** The manager named `id`; `null` for Bun when it is not installed. */
export function managerOf(id) {
    if (id === 'npm' || id === 'pnpm') return manager(id, id)
    if (id === 'bun') {
        const binary = bunBinary()
        return binary === null ? null : manager('bun', binary)
    }
    throw new Error(`unknown package manager ${id}: npm, pnpm or bun`)
}

export const MANAGER_IDS = ['npm', 'pnpm', 'bun']
