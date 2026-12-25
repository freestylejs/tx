// The two published tarballs: `@tailwind-x/core` and `@tailwind-x/runtime`, packed from the built tree, and the install-hook
// guard: neither may declare a dependency install hook.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const PUBLISHED = [
    { name: '@tailwind-x/runtime', dir: 'packages/runtime' },
    { name: '@tailwind-x/core', dir: 'packages/core' },
]

/** The install hooks a published package may not declare: no dependency install hook. */
export const INSTALL_HOOKS = ['preinstall', 'install', 'postinstall', 'prepare']

/** The install hooks `manifest` declares, in `INSTALL_HOOKS` order; none is the only passing answer. */
export function installHooks(manifest) {
    const scripts = manifest?.scripts ?? {}
    return INSTALL_HOOKS.filter((hook) => Object.hasOwn(scripts, hook))
}

function run(argv, cwd) {
    const result = spawnSync(argv[0], argv.slice(1), {
        cwd,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    })
    if (result.status !== 0)
        throw new Error(
            `${argv.join(' ')} failed in ${cwd}\n${result.stdout}\n${result.stderr}`
        )
    return result.stdout
}

/** The `package.json` inside a tarball, as the registry would serve it. */
export function packedManifest(tarball) {
    return JSON.parse(
        run(
            ['tar', '-xzOf', tarball, 'package/package.json'],
            path.dirname(tarball)
        )
    )
}

/**
 * Packs both packages into `<work>/pack` once (`repack` packs again). The facade must ship its built `dist` and no
 * sources: a tarball packed while `dist` was being rebuilt has no bin, and is refused. Both ship `README.md` and
 * `LICENSE`.
 */
export function packTarballs(repository, work, { repack = false } = {}) {
    const dir = path.join(work, 'pack')
    mkdirSync(dir, { recursive: true })
    const tarballs = {}
    for (const { name, dir: source } of PUBLISHED) {
        const stem = name.replace('@', '').replace('/', '-')
        // `tailwind-x-core-<version>.tgz`.
        let tarball = readdirSync(dir).find((file) =>
            new RegExp(`^${stem}-\\d.*\\.tgz$`, 'u').test(file)
        )
        if (tarball === undefined || repack) {
            const before = new Set(readdirSync(dir))
            run(
                ['pnpm', 'pack', '--pack-destination', dir],
                path.join(repository, source)
            )
            tarball =
                readdirSync(dir).find(
                    (file) => file.endsWith('.tgz') && !before.has(file)
                ) ?? tarball
            if (tarball === undefined)
                throw new Error(`pnpm pack produced no tarball for ${name}`)
        }
        tarballs[name] = path.join(dir, tarball)
    }
    const listing = run(['tar', '-tzf', tarballs['@tailwind-x/core']], dir)
    if (/node_modules|\/src\//u.test(listing))
        throw new Error(`the facade tarball ships sources:\n${listing}`)
    if (!listing.includes('package/dist/bin.js'))
        throw new Error(
            'the facade tarball has no dist/bin.js: pack after a finished build'
        )
    // The registry page shows the README; the MIT license's notice travels with every copy.
    for (const [name, tarball] of Object.entries(tarballs)) {
        const files = run(['tar', '-tzf', tarball], dir).split('\n')
        for (const required of ['package/README.md', 'package/LICENSE'])
            if (!files.includes(required))
                throw new Error(`the ${name} tarball has no ${required}`)
    }
    // The facade inlines third-party packages (the CLI's TUI): their licenses require the notices in every copy.
    if (!listing.includes('package/dist/THIRD_PARTY_NOTICES.txt'))
        throw new Error('the facade tarball has no THIRD_PARTY_NOTICES.txt')
    return tarballs
}

/** The facade's version, as the consumers' `tx version` must print it. */
export function facadeVersion(repository) {
    const file = path.join(repository, 'packages/core/package.json')
    if (!existsSync(file)) throw new Error(`no ${file}`)
    return JSON.parse(readFileSync(file, 'utf8')).version
}
