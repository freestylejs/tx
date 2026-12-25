/**
 * I10 at the command level, live tier on both edges: a real `tx build` process per containment case,
 * each after a good build of the same project. Each case gives its diagnostic within the deadline, the process exits
 * 1, and nothing is published: the committed CSS and `.tx/` are byte-identical to the good build's.
 * - a plugin that never returns (`while (true)` at import): the host's state-load deadline, TX1406;
 * - a plugin that crashes the host (`process.exit`): TX1406 at once;
 * - an `@source` file that is a FIFO: no stalled read; the deadline bounds Oxide and the host;
 * - a store record the build opens replaced by a FIFO ("a stalled store"): TX0004 naming it, at once; the Level 1
 *   record is checked before its path reaches the host (a record the build only marks as used is never opened);
 * - Tailwind uninstalled: TX1402; Oxide uninstalled: TX1405;
 * - Tailwind reachable only through `NODE_PATH`: the host never sees it, TX1402.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    type Edge,
    edgePackage,
    edgeProject,
    tempProject,
} from '@tailwind-x/testkit'
import { describe, test } from 'vitest'

const PACKAGES = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../..'
)
const BIN = path.join(PACKAGES, 'core/src/bin.ts')
/** The host's state-load deadline (`DEFAULT_HOST_DEADLINES.loadState`). */
const LOAD_DEADLINE_MS = 30_000
/** Spawning the process and both children, the config, Level 1 and the kill, on a loaded machine. */
const MARGIN_MS = 25_000

const FILES = {
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nconst style = tx.style({ padding: 'p-4' })\nexport const card = tx.className(style)\n`,
}

/** `tx build` as a process in `root`: its exit status, output and wall time. */
function txBuild(root: string, env: Record<string, string> = {}) {
    const inherited = { ...process.env }
    delete inherited.NODE_PATH
    const started = performance.now()
    const run = spawnSync(
        process.execPath,
        ['--conditions=@tailwind-x/source', BIN, 'build'],
        {
            cwd: root,
            encoding: 'utf8',
            env: { ...inherited, TX_FORMAT: 'line', ...env },
            timeout: LOAD_DEADLINE_MS + MARGIN_MS + 30_000,
        }
    )
    return {
        status: run.status,
        output: `${run.stdout}${run.stderr}`,
        ms: performance.now() - started,
    }
}

/** A digest of what a build publishes: the CSS output and every file under `.tx/`. */
function published(root: string): string {
    const hash = createHash('sha256')
    const files = [path.join(root, 'dist/app.css')]
    const walk = (dir: string) => {
        if (!fs.existsSync(dir)) return
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) walk(full)
            else files.push(full)
        }
    }
    walk(path.join(root, '.tx'))
    for (const file of files.sort())
        hash.update(path.relative(root, file))
            .update('\0')
            .update(fs.existsSync(file) ? fs.readFileSync(file) : 'absent')
    return hash.digest('hex')
}

/** A project after one good build; `fault` breaks it, then `tx build` must contain the fault. */
function assertContained(
    edge: Edge,
    fault: (root: string) => Record<string, string> | void,
    expected: { code: string; withinMs: number; names?: string }
): void {
    const root = edgeProject(edge, FILES)
    const good = txBuild(root)
    assert.equal(good.status, 0, good.output)
    const before = published(root)
    const env = fault(root) ?? {}
    const run = txBuild(root, env)
    assert.equal(run.status, 1, run.output)
    assert.match(run.output, new RegExp(`\\b${expected.code}\\b`, 'u'))
    if (expected.names !== undefined)
        assert.ok(run.output.includes(expected.names), run.output)
    assert.ok(
        run.ms < expected.withinMs,
        `${expected.code} took ${Math.round(run.ms)} ms (limit ${expected.withinMs})`
    )
    assert.equal(published(root), before, 'nothing is published')
}

const write = (root: string, file: string, text: string) =>
    fs.writeFileSync(path.join(root, file), text)

const mkfifo = (file: string) => execFileSync('mkfifo', [file])

/** The one store record whose file name starts with `prefix` (`<type>.<digest>.json`). */
function storeRecord(root: string, prefix: string): string {
    const store = path.join(root, 'node_modules/.cache/tailwind-x')
    const names = fs
        .readdirSync(store)
        .filter((name) => name.startsWith(prefix))
    assert.equal(names.length, 1, `one ${prefix} record: ${names.join(', ')}`)
    return path.join(store, names[0]!)
}

const AT_ONCE_MS = MARGIN_MS

for (const edge of ['4.0.0', '4.3.5'] as const)
    describe(`containment on Tailwind ${edge}`, { timeout: 300_000 }, () => {
        test('a plugin that never returns: TX1406 within the state-load deadline', () => {
            assertContained(
                edge,
                (root) => {
                    write(
                        root,
                        'src/spin.js',
                        'while (true) {}\nexport default {}\n'
                    )
                    write(
                        root,
                        'src/styles.css',
                        '@import "tailwindcss";\n@plugin "./spin.js";\n'
                    )
                },
                { code: 'TX1406', withinMs: LOAD_DEADLINE_MS + MARGIN_MS }
            )
        })

        test('a plugin that crashes the host: TX1406 at once', () => {
            assertContained(
                edge,
                (root) => {
                    write(
                        root,
                        'src/crash.js',
                        'process.exit(3)\nexport default {}\n'
                    )
                    write(
                        root,
                        'src/styles.css',
                        '@import "tailwindcss";\n@plugin "./crash.js";\n'
                    )
                },
                { code: 'TX1406', withinMs: AT_ONCE_MS }
            )
        })

        test('an @source FIFO is bounded; a stalled scan fails and publishes nothing', () => {
            const root = edgeProject(edge, {
                ...FILES,
                'src/styles.css':
                    '@import "tailwindcss";\n@source "./feed.html";\n',
                'src/feed.html': '',
            })
            const good = txBuild(root)
            assert.equal(good.status, 0, good.output)
            const before = published(root)
            fs.rmSync(path.join(root, 'src/feed.html'))
            mkfifo(path.join(root, 'src/feed.html'))
            const run = txBuild(root)
            assert.ok(
                run.ms < LOAD_DEADLINE_MS + MARGIN_MS,
                `took ${Math.round(run.ms)} ms: ${run.output}`
            )
            // The 4.0 scanner omits the FIFO; 4.3 scans it and the host must contain the blocked read.
            if (edge === '4.0.0') {
                assert.equal(run.status, 0, run.output)
                assert.match(run.output, /tx: ok/u)
            } else {
                assert.equal(run.status, 1, run.output)
                assert.match(run.output, /\bTX1406\b/u)
            }
            assert.equal(
                published(root),
                before,
                'the FIFO run publishes no changed CSS or types'
            )
        })

        test('the Level 1 head replaced by a FIFO: TX0004 naming it, at once', () => {
            assertContained(
                edge,
                (root) => {
                    const head = storeRecord(root, 'tx-level-one-head.')
                    fs.rmSync(head)
                    mkfifo(head)
                },
                {
                    code: 'TX0004',
                    withinMs: AT_ONCE_MS,
                    names: 'tx-level-one-head.',
                }
            )
        })

        test('the Level 1 record replaced by a FIFO, its head gone: TX0004 before the host reads it', () => {
            assertContained(
                edge,
                (root) => {
                    fs.rmSync(storeRecord(root, 'tx-level-one-head.'))
                    const record = storeRecord(root, 'tx-level-one.')
                    fs.rmSync(record)
                    mkfifo(record)
                },
                { code: 'TX0004', withinMs: AT_ONCE_MS, names: 'tx-level-one.' }
            )
        })

        test('Tailwind uninstalled: TX1402', () => {
            assertContained(
                edge,
                (root) => {
                    fs.rmSync(path.join(root, 'node_modules/tailwindcss'))
                },
                { code: 'TX1402', withinMs: AT_ONCE_MS }
            )
        })

        test('Oxide uninstalled: TX1405', () => {
            assertContained(
                edge,
                (root) => {
                    fs.rmSync(
                        path.join(root, 'node_modules/@tailwindcss/oxide')
                    )
                },
                { code: 'TX1405', withinMs: AT_ONCE_MS }
            )
        })

        test('Tailwind only on NODE_PATH: the host never sees it, TX1402', () => {
            assertContained(
                edge,
                (root) => {
                    fs.rmSync(path.join(root, 'node_modules/tailwindcss'))
                    const elsewhere = tempProject({}, 'tx-node-path-')
                    fs.mkdirSync(path.join(elsewhere, 'node_modules'))
                    fs.symlinkSync(
                        edgePackage(edge, 'tailwindcss'),
                        path.join(elsewhere, 'node_modules/tailwindcss'),
                        'dir'
                    )
                    return { NODE_PATH: path.join(elsewhere, 'node_modules') }
                },
                { code: 'TX1402', withinMs: AT_ONCE_MS }
            )
        })
    })
