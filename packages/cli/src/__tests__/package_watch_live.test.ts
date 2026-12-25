/**
 * `tx package --watch` through the real session and both real targets on both Tailwind edges: the first cycle is the
 * one-shot `tx package`; an edit to a library source, an edit to its theme and a `package.json` version change are each
 * one cycle that rewrites both targets, whose bytes equal a fresh one-shot `tx package` of the same files (architecture I1,
 * I11); each cycle prints one schema-valid JSON document, or in the line layout what it packaged and its summary; the
 * interrupt ends the loop with exit 0.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Session } from '@tailwind-x/session'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'
import { schemaErrors } from './support/schema.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const manifest = (version: string) =>
    JSON.stringify({
        name: '@acme/kit',
        version,
        dependencies: { '@tailwind-x/runtime': '^1.0.0' },
    })

const LIBRARY = {
    'tx.config.ts': `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'],
        output: './dist/app.css',
      },
    },
    package: { linked: 'dist/tx', precompiled: 'dist/precompiled' },
}
`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/design.ts': `import { tx } from '@tailwind-x/core'

export const kitTokens = tx.defineTokens({ color: { brand: tx.token() } })
export const kitTheme = tx.createTheme(kitTokens, { color: { brand: ['#a0b4ff', '#0b0d12'] } }, { defaultMode: 'system' })
`,
    'src/card.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-4', color: 'text-red-500' } })
export const card = tx.className(styles.base)
`,
    'src/index.ts': `export { card } from './card.js'\nexport { kitTheme } from './design.js'\n`,
    'package.json': manifest('1.0.0'),
}

/** The files of both targets, relative to the project, with their text. */
function targets(root: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const directory of ['dist/tx', 'dist/precompiled']) {
        const base = path.join(root, directory)
        for (const file of fs
            .readdirSync(base, { recursive: true, encoding: 'utf8' })
            .sort())
            if (fs.statSync(path.join(base, file)).isFile())
                out[`${directory}/${file.split(path.sep).join('/')}`] =
                    fs.readFileSync(path.join(base, file), 'utf8')
    }
    return out
}

const program = (
    root: string,
    out: string[],
    onInterrupt?: (stop: () => void) => () => void
) =>
    new CliProgram({
        version: '0.0.0',
        io: { stdout: (text) => out.push(text), stderr: () => undefined },
        cwd: root,
        env: {},
        isTTY: false,
        ...(onInterrupt ? { onInterrupt } : {}),
        startSession: (options) => Session.start(options),
    })

/** A fresh one-shot `tx package` of the same library files in a project of its own: its targets. */
async function oneShot(edge: Edge, files: Record<string, string>) {
    const root = edgeProject(edge, files)
    const out: string[] = []
    assert.equal(await program(root, out).run(['package']), 0, out.join(''))
    return targets(root)
}

interface Cycle {
    readonly cycle?: number
    readonly ok: boolean
    readonly command: string
    readonly diagnostics: readonly {
        code: string
        severity: string
        message: string
    }[]
    readonly entries: readonly { id: string; status: string }[]
}

function reportOf(line: string): Cycle {
    const document: unknown = JSON.parse(line)
    assert.deepEqual(schemaErrors(document), [], line)
    return document as Cycle
}

/** Runs `tx package --watch` until `stop()`; `out` collects stdout as it comes. */
function watch(root: string, format: 'json' | 'line') {
    const out: string[] = []
    let stop: (() => void) | null = null
    const exit = program(root, out, (handler) => {
        stop = handler
        return () => undefined
    }).run(['package', '--watch', '--format', format])
    const text = async (pattern: RegExp) => {
        for (let waited = 0; waited < 120_000; waited += 25) {
            if (pattern.test(out.join(''))) return out.join('')
            await sleep(25)
        }
        throw new Error(`no ${pattern}: ${out.join('')}`)
    }
    const cycle = async (count: number): Promise<Cycle> => {
        await text(new RegExp(`"cycle":${count}\\b`, 'u'))
        const documents = out
            .join('')
            .split('\n')
            .filter((line) => line.length > 0)
            .map(reportOf)
        const document = documents[count - 1]
        assert.ok(document)
        assert.equal(document.cycle, count)
        return document
    }
    return {
        cycle,
        text,
        stop: async () => {
            assert.ok(stop, 'the watch installed its interrupt')
            stop()
            return exit
        },
    }
}

for (const edge of EDGES)
    describe(`tx package --watch on Tailwind ${edge}`, () => {
        test(
            'a source edit, a theme edit and a version change each rewrite both targets as a fresh tx package would',
            { timeout: 600_000 },
            async () => {
                const files: Record<string, string> = { ...LIBRARY }
                const root = edgeProject(edge, files)
                const write = (file: string, text: string) => {
                    files[file] = text
                    fs.writeFileSync(path.join(root, file), text)
                }
                const run = watch(root, 'json')
                const first = await run.cycle(1)
                assert.equal(first.ok, true)
                assert.equal(first.command, 'package')
                assert.deepEqual(targets(root), await oneShot(edge, files))

                write(
                    'src/card.ts',
                    files['src/card.ts']!.replace('p-4', 'p-8')
                )
                assert.equal((await run.cycle(2)).ok, true)
                const edited = targets(root)
                assert.match(JSON.stringify(edited), /p-8/u)
                assert.deepEqual(edited, await oneShot(edge, files))

                write(
                    'src/design.ts',
                    files['src/design.ts']!.replace('#a0b4ff', '#00ff00')
                )
                assert.equal((await run.cycle(3)).ok, true)
                const themed = targets(root)
                assert.match(JSON.stringify(themed), /#00ff00/iu)
                assert.deepEqual(themed, await oneShot(edge, files))

                write('package.json', manifest('2.0.0'))
                assert.equal((await run.cycle(4)).ok, true)
                const released = targets(root)
                assert.match(
                    released['dist/tx/app.txm']!,
                    /"version": ?"2\.0\.0"/u
                )
                assert.deepEqual(released, await oneShot(edge, files))

                assert.equal(await run.stop(), 0)
            }
        )

        test(
            'the line layout: what each cycle packaged, then its summary; a failed edit writes nothing',
            { timeout: 300_000 },
            async () => {
                const root = edgeProject(edge, LIBRARY)
                const run = watch(root, 'line')
                const first = await run.text(/tx: cycle 1: ok\n$/u)
                assert.match(
                    first,
                    /^packaged app: sha256:[0-9a-f]{64} -> dist\/tx\/app\.txm\npackaged app: sha256:[0-9a-f]{64} -> dist\/precompiled\/\.tx-source\/app\ntx: cycle 1: ok\n$/u
                )
                const before = targets(root)
                fs.writeFileSync(
                    path.join(root, 'src/card.ts'),
                    LIBRARY['src/card.ts'].replace('p-4', 'p-nope')
                )
                const text = await run.text(
                    /tx: cycle 2: 1 error, 0 warnings\n$/u
                )
                assert.match(text, /src\/card\.ts:3:\d+: error TX1202: /u)
                assert.deepEqual(targets(root), before, 'nothing written')
                assert.equal(await run.stop(), 0)
            }
        )
    })

interface PublishedFile {
    readonly bytes: string
    readonly mtime: number
}

/** Snapshots the published files, excluding transient coordination and store files. */
function publication(root: string): Record<string, PublishedFile> {
    const files = [
        'out-css/app.css',
        '.tx/env.d.ts',
        ...fs
            .readdirSync(path.join(root, '.tx/types'), {
                recursive: true,
                encoding: 'utf8',
            })
            .map((file) => path.join('.tx/types', file)),
        ...Object.keys(targets(root)),
    ]
    return Object.fromEntries(
        files.flatMap((file) => {
            const absolute = path.join(root, file)
            const stat = fs.statSync(absolute)
            return stat.isFile()
                ? [
                      [
                          file,
                          {
                              bytes: fs.readFileSync(absolute, 'utf8'),
                              mtime: stat.mtimeMs,
                          },
                      ] as const,
                  ]
                : []
        })
    )
}

const accentCss =
    LIBRARY['src/styles.css'] +
    '@theme { --color-package-accent: #123456; }\n@source inline("bg-package-accent");\n'

const publicationFiles = {
    ...LIBRARY,
    'tx.config.ts': LIBRARY['tx.config.ts'].replace(
        './dist/app.css',
        './out-css/app.css'
    ),
    'tsconfig.json': JSON.stringify({ include: ['src', '.tx/env.d.ts'] }),
}

async function fresh(root: string) {
    const out: string[] = []
    const exit = await program(root, out).run(['package', '--format', 'json'])
    const report = reportOf(out.join(''))
    return { exit, report }
}

function change(root: string, file: string, text: string) {
    fs.writeFileSync(path.join(root, file), text)
}

function lock(root: string, directory: string): () => void {
    const absolute = path.join(root, directory)
    const directories = [
        absolute,
        ...fs
            .readdirSync(absolute, { recursive: true, encoding: 'utf8' })
            .map((file) => path.join(absolute, file))
            .filter((file) => fs.statSync(file).isDirectory()),
    ]
    for (const dir of directories) fs.chmodSync(dir, 0o555)
    return () => {
        for (const dir of directories) fs.chmodSync(dir, 0o755)
    }
}

describe('package publication parity', () => {
    test.skipIf(process.platform === 'win32' || process.getuid?.() === 0).each([
        ['CSS', 'out-css'],
        ['types', '.tx/types'],
    ])(
        'a failed %s publication preserves CSS, types and package targets and can retry on an identity edit',
        { timeout: 300_000 },
        async (_kind, directory) => {
            const watched = edgeProject('4.3.5', publicationFiles)
            const once = edgeProject('4.3.5', publicationFiles)
            const run = watch(watched, 'json')
            let unlock: () => void = () => undefined
            try {
                assert.equal((await run.cycle(1)).ok, true)
                assert.equal((await fresh(once)).exit, 0)
                const previous = [publication(watched), publication(once)]
                const unlockWatch = lock(watched, directory)
                unlock = unlockWatch
                const unlockOnce = lock(once, directory)
                unlock = () => {
                    unlockWatch()
                    unlockOnce()
                }
                for (const root of [watched, once])
                    change(root, 'src/styles.css', accentCss)
                const failed = await run.cycle(2)
                const expected = await fresh(once)
                assert.equal(expected.exit, 1)
                assert.equal(failed.ok, false, JSON.stringify(failed))
                assert.deepEqual(
                    publication(watched)['out-css/app.css'],
                    previous[0]?.['out-css/app.css']
                )
                assert.deepEqual(publication(watched), previous[0])
                assert.deepEqual(publication(once), previous[1])
                // Transaction temporary names are unique per attempt.
                const diagnostics = (report: Cycle) =>
                    report.diagnostics.map((item) => ({
                        ...item,
                        message: item.message.replace(
                            /\.[a-f0-9]{12}\.tx-tmp/gu,
                            '.tx-tmp'
                        ),
                    }))
                assert.deepEqual(
                    diagnostics(failed),
                    diagnostics(expected.report)
                )
                assert.ok(
                    failed.diagnostics.some((item) => item.code === 'TX0004')
                )
                assert.deepEqual(failed.entries, expected.report.entries)

                unlock()
                unlock = () => undefined
                // No second source edit: the failed revision, not the old commit, must be retried.
                for (const root of [watched, once])
                    change(root, 'package.json', manifest('2.0.0'))
                assert.equal((await run.cycle(3)).ok, true)
                assert.equal((await fresh(once)).exit, 0)
                const after = publication(watched)
                const bytes = (files: ReturnType<typeof publication>) =>
                    Object.fromEntries(
                        Object.entries(files).map(([file, record]) => [
                            file,
                            record.bytes,
                        ])
                    )
                assert.deepEqual(bytes(after), bytes(publication(once)))
                assert.match(
                    after['out-css/app.css']?.bytes ?? '',
                    /bg-package-accent/u
                )
                assert.notDeepEqual(after, previous[0])
            } finally {
                unlock()
                assert.equal(await run.stop(), 0)
            }
        }
    )

    test(
        'a packaging-only failure retains the completed CSS and types build',
        { timeout: 300_000 },
        async () => {
            const files = {
                ...publicationFiles,
                'src/card.ts': LIBRARY['src/card.ts'].replace(
                    'card = tx.className(styles.base)',
                    'card = (xstyle?: unknown) => tx.className(styles.base, xstyle)'
                ),
            }
            const watched = edgeProject('4.3.5', files)
            const once = edgeProject('4.3.5', files)
            const run = watch(watched, 'json')
            try {
                assert.equal((await run.cycle(1)).ok, true)
                assert.equal((await fresh(once)).exit, 0)
                const previous = [targets(watched), targets(once)]
                const priorTypes =
                    publication(watched)['.tx/types/app/schema.d.ts']
                assert.ok(priorTypes)
                for (const root of [watched, once])
                    change(
                        root,
                        'package.json',
                        JSON.stringify({ name: '@acme/kit', version: '1.0.0' })
                    )
                const missingRuntime = await run.cycle(2)
                assert.equal(missingRuntime.ok, false)
                assert.ok(
                    missingRuntime.diagnostics.some(
                        (item) => item.code === 'TX1906'
                    )
                )
                for (const root of [watched, once])
                    change(root, 'src/styles.css', accentCss)
                const failed = await run.cycle(3)
                const expected = await fresh(once)
                assert.equal(expected.exit, 1)
                assert.equal(failed.ok, false)
                assert.deepEqual(
                    failed.diagnostics,
                    expected.report.diagnostics
                )
                assert.ok(
                    failed.diagnostics.some((item) => item.code === 'TX1906')
                )
                for (const [index, root] of [watched, once].entries()) {
                    assert.match(
                        fs.readFileSync(
                            path.join(root, 'out-css/app.css'),
                            'utf8'
                        ),
                        /bg-package-accent/u
                    )
                    assert.deepEqual(targets(root), previous[index])
                }
                const next = publication(watched)
                const freshFiles = publication(once)
                assert.notEqual(
                    next['.tx/types/app/schema.d.ts']?.bytes,
                    priorTypes.bytes
                )
                for (const [file, record] of Object.entries(next))
                    assert.equal(record.bytes, freshFiles[file]?.bytes, file)
            } finally {
                assert.equal(await run.stop(), 0)
            }
        }
    )
})
