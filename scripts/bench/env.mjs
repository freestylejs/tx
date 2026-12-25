// The bench's shared ground: the repository, one Vite for both apps, the two plugins, an edge's packages, the load.
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const REPO = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..'
)
export const EDGES = ['4.0.0', '4.3.5']

/**
 * Where TX's Vite host is loaded from: `dist`, the bundled facade a user installs (`packages/core/dist`, built by
 * `pnpm -r build`; the default), or `source`, the workspace sources under the source condition (type stripping and
 * one file per module: about 0.3 s more per build than a user pays). Set by `run.mjs --from=`, inherited by the
 * processes it spawns through `TX_BENCH_FROM`.
 */
export function benchFrom() {
    const from = process.env.TX_BENCH_FROM ?? 'dist'
    if (from !== 'dist' && from !== 'source')
        throw new Error(`TX_BENCH_FROM=${from}: dist or source`)
    return from
}

/** The Node flags of a bench process: the source condition only when TX runs from its sources. */
export function nodeFlags() {
    return benchFrom() === 'source' ? ['--conditions=@tailwind-x/source'] : []
}

/** The bundled facade, with what identifies the build: the bench records which tree its numbers came from. */
export function facadeDist() {
    const directory = path.join(REPO, 'packages/core/dist')
    const entry = path.join(directory, 'vite.js')
    if (!fs.existsSync(entry))
        throw new Error(`${entry} is missing: run pnpm -r build first`)
    const bytes = fs.readFileSync(entry)
    return {
        directory,
        entry,
        builtAt: fs.statSync(entry).mtime.toISOString(),
        viteJsSha256: createHash('sha256').update(bytes).digest('hex'),
    }
}

/** The real directory of a package the edge installs (packages/testkit/edges/tw-<edge>). */
export function edgePackage(edge, name) {
    return fs.realpathSync(
        path.join(
            REPO,
            'packages/testkit/edges',
            `tw-${edge}`,
            'node_modules',
            name
        )
    )
}

/**
 * One Vite for both apps: the workspace root's, which is also the copy the edges' `@tailwindcss/vite` resolves as its
 * peer, so the plain app never runs two Vites in one process. TX's Vite host imports Vite for types only.
 */
export function viteDirectory() {
    return fs.realpathSync(path.join(REPO, 'node_modules/vite'))
}

export async function loadVite() {
    const directory = viteDirectory()
    const vite = await import(
        pathToFileURL(path.join(directory, 'dist/node/index.js')).href
    )
    const { version } = JSON.parse(
        fs.readFileSync(path.join(directory, 'package.json'), 'utf8')
    )
    return { vite, version }
}

/** The file an `exports` entry names for `import`. */
const importEntry = (value) =>
    typeof value === 'string'
        ? value
        : importEntry(value.import ?? value.default)

/** The plugin of an app: TX's Vite host (bundled or from the sources, `benchFrom`), or the edge's own `@tailwindcss/vite`. */
export async function loadPlugin(kind, edge) {
    if (kind === 'tx' && benchFrom() === 'dist') {
        const { default: tx } = await import(
            pathToFileURL(facadeDist().entry).href
        )
        return tx()
    }
    if (kind === 'tx') {
        const { tx } = await import(
            pathToFileURL(path.join(REPO, 'packages/hosts/src/vite/index.ts'))
                .href
        )
        return tx()
    }
    const directory = edgePackage(edge, '@tailwindcss/vite')
    const exported = JSON.parse(
        fs.readFileSync(path.join(directory, 'package.json'), 'utf8')
    ).exports['.']
    const module = await import(
        pathToFileURL(path.join(directory, importEntry(exported))).href
    )
    return module.default()
}

/** The Vite config of an app; from the sources, TX's app resolves the workspace runtime to its sources too, as the live tests do. */
export function viteConfig(vite, kind, root, plugin) {
    return {
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [plugin],
        resolve:
            kind === 'tx' && benchFrom() === 'source'
                ? {
                      conditions: [
                          '@tailwind-x/source',
                          ...vite.defaultClientConditions,
                      ],
                  }
                : {},
    }
}

/**
 * The load averages (1, 5, 15 minutes) as `1.00, 2.00, 3.00`, reported beside every number. Linux prints
 * `load average: 1.00, 2.00, 3.00`; macOS prints `load averages: 1.00 2.00 3.00`, with a decimal comma in some locales.
 */
export function load() {
    const line = execSync('uptime').toString().trim()
    return loadAverages(line)
}

/** The three averages of an `uptime` line; a line without them is an error, never a number read from the clock. */
export function loadAverages(line) {
    const averages = /load averages?: (.*)$/u
        .exec(line)?.[1]
        ?.trim()
        .split(/,?\s+/u)
        .map((value) => value.replace(',', '.'))
    if (
        averages?.length !== 3 ||
        averages.some((v) => !/^\d+(\.\d+)?$/u.test(v))
    )
        throw new Error(`uptime printed no load averages: ${line}`)
    return averages.join(', ')
}

export function median(values) {
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN
}
