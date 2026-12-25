/**
 * `tx check` through the real session and children on both Tailwind edges (integrations guide, "CLI"): no build output
 * and no cache, the `.tx/` types as `tx prepare` writes them, every mistake of every entry by file, line and column,
 * TX0010 for an include that matches nothing, repeatable `--entry` that leaves the other entry's files alone, an
 * unknown entry with the nearest one, exit codes 0/1/2, and every JSON document validated against the shipped schema.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { compareUtf8 } from '@tailwind-x/model'
import { Session, STORE_DIRECTORY } from '@tailwind-x/session'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'
import { schemaErrors } from './support/schema.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const CONFIG = `export default {
    defaultEntry: 'app',
    entries: {
        app: { css: './src/app.css', include: ['./src/app/**/*.ts'], output: './dist/app.css' },
        admin: { css: './src/admin.css', include: ['./src/admin/**/*.ts', './src/legacy/**/*.ts'], output: './dist/admin.css' },
    },
}
`

const card = (padding: string) =>
    `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: '${padding}' })\n`
const panel = (key: string) =>
    `import { tx } from '@tailwind-x/core/entries/admin'\n\nexport const panel = tx.style({\n    margin: 'm-2',\n    ${key}: 'p-4',\n})\n`

function projectOn(edge: Edge, files: Readonly<Record<string, string>> = {}) {
    return edgeProject(edge, {
        'package.json': '{ "name": "@acme/web", "version": "1.0.0" }\n',
        'tx.config.ts': CONFIG,
        'src/app.css': '@import "tailwindcss";\n',
        'src/admin.css': '@import "tailwindcss";\n',
        'src/app/card.ts': card('p-4'),
        'src/app/list.ts': card('p-2'),
        'src/admin/panel.ts': panel('padding'),
        ...files,
    })
}

async function tx(
    args: readonly string[],
    cwd: string,
    env: Record<string, string> = {}
) {
    const out: string[] = []
    const err: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => err.push(text),
        },
        cwd,
        env,
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(args)
    return { code, out: out.join(''), err: err.join('') }
}

/** Parses a JSON report and checks it against `diagnostics.schema.json`. */
function documentOf(text: string): {
    ok: boolean
    command: string
    entries: { id: string; status: string; projectionMode: string }[]
    diagnostics: {
        code: string
        severity: string
        location?: { file: string; line?: number }
    }[]
} {
    const document = JSON.parse(text)
    assert.deepEqual(schemaErrors(document), [], text)
    return document
}

/** Bytes and mtime of each file under `directories` of `root`. */
function snapshot(root: string, directories: readonly string[]) {
    const out: Record<string, [string, number]> = {}
    for (const directory of directories) {
        const full = path.join(root, directory)
        if (!fs.existsSync(full)) continue
        const files = fs.statSync(full).isFile()
            ? [full]
            : fs
                  .readdirSync(full, { recursive: true })
                  .map((file) => path.join(full, String(file)))
        for (const file of files)
            if (fs.statSync(file).isFile())
                out[path.relative(root, file)] = [
                    fs.readFileSync(file, 'utf8'),
                    fs.statSync(file).mtimeMs,
                ]
    }
    return out
}

for (const edge of EDGES)
    describe(`tx check on Tailwind ${edge}`, { timeout: 240_000 }, () => {
        test('ok: exit 0, the types written, no build output and no cache; TX0010 for an include that matches nothing', async () => {
            const root = projectOn(edge)
            const line = await tx(['check'], root)
            assert.equal(line.code, 0, line.out + line.err)
            assert.equal(
                line.out,
                [
                    'tx.config.ts: warning TX0010: include ./src/legacy/**/*.ts of entry admin matches no file',
                    'tx.config.ts: fix TX0010: Fix the pattern in tx.config.ts so it matches your source files, or remove it.',
                    'tx: 0 errors, 1 warning',
                    '',
                ].join('\n')
            )
            assert.ok(fs.existsSync(path.join(root, '.tx/env.d.ts')))
            assert.ok(
                fs.existsSync(path.join(root, '.tx/types/admin/schema.d.ts'))
            )
            assert.equal(
                fs.existsSync(path.join(root, 'dist')),
                false,
                'no CSS output'
            )
            assert.equal(
                fs.existsSync(path.join(root, STORE_DIRECTORY)),
                false,
                'no cache'
            )

            // pretty prints TX0010 on stderr before the progress view.
            const pretty = await tx(['check', '--format', 'pretty'], root)
            assert.match(pretty.err, /^tx\.config\.ts: warning TX0010: /u)
            assert.doesNotMatch(pretty.out, /TX0010/u)
            assert.match(
                pretty.out,
                /^tx check app: ok, \d+ classes\ntx check admin: ok, \d+ classes\n/u
            )

            const json = documentOf(
                (await tx(['check'], root, { TX_FORMAT: 'json' })).out
            )
            assert.equal(json.ok, true)
            assert.deepEqual(
                json.entries.map((entry) => [
                    entry.id,
                    entry.status,
                    entry.projectionMode,
                ]),
                [
                    ['app', 'ok', 'complete'],
                    ['admin', 'ok', 'complete'],
                ]
            )
        })

        test('every mistake of every entry, by file, line and column; exit 1; the types still written', async () => {
            const root = projectOn(edge, {
                'src/app/card.ts': card('p-nope'),
                'src/app/list.ts': card('px-nope'),
                'src/admin/panel.ts': panel('paddng'),
            })
            const line = await tx(['check'], root)
            assert.equal(line.code, 1, line.out)
            const located = [
                ...line.out.matchAll(
                    /^(src\/[^:]+):(\d+):(\d+): (error|warning) (TX\d{4})/gmu
                ),
            ].map((match) => ({
                file: match[1]!,
                line: Number(match[2]),
                column: Number(match[3]),
                code: match[5]!,
            }))
            assert.deepEqual(
                located.map((item) => [item.file, item.code]),
                [
                    ['src/admin/panel.ts', 'TX1209'],
                    ['src/app/card.ts', 'TX1202'],
                    ['src/app/list.ts', 'TX1202'],
                ]
            )
            const sorted = [...located].sort(
                (a, b) =>
                    compareUtf8(a.file, b.file) ||
                    a.line - b.line ||
                    a.column - b.column
            )
            assert.deepEqual(located, sorted)
            assert.match(line.out, /\ntx: 3 errors, 1 warning\n$/u)
            assert.ok(
                fs.existsSync(path.join(root, '.tx/types/app/schema.d.ts')),
                'types as prepare writes them'
            )
            assert.equal(fs.existsSync(path.join(root, 'dist')), false)

            const json = documentOf(
                (await tx(['check', '--format', 'json'], root)).out
            )
            assert.equal(json.ok, false)
            assert.deepEqual(
                json.diagnostics.map((d) => [
                    d.code,
                    d.severity,
                    d.location?.file,
                ]),
                [
                    ['TX0010', 'warning', 'tx.config.ts'],
                    ['TX1209', 'error', 'src/admin/panel.ts'],
                    ['TX1202', 'error', 'src/app/card.ts'],
                    ['TX1202', 'error', 'src/app/list.ts'],
                ]
            )
            assert.doesNotMatch(
                JSON.stringify(json),
                new RegExp(root.replaceAll('/', '\\/'), 'u')
            )
        })

        test("repeatable --entry: only those entries; another entry's outputs and types stay as they are", async () => {
            const root = projectOn(edge)
            assert.equal((await tx(['build'], root)).code, 0)
            const kept = snapshot(root, ['dist/app.css', '.tx/types/app'])
            assert.ok(Object.keys(kept).length > 1)
            fs.writeFileSync(path.join(root, 'src/app/card.ts'), card('p-8'))
            fs.writeFileSync(
                path.join(root, 'src/admin/panel.ts'),
                panel('padding').replace('m-2', 'm-3')
            )
            for (const command of ['check', 'build', 'prepare']) {
                const run = await tx(
                    [command, '--entry', 'admin', '--format', 'json'],
                    root
                )
                assert.equal(run.code, 0, `${command}: ${run.out}`)
                const document = documentOf(run.out)
                assert.equal(document.command, command)
                assert.deepEqual(
                    document.entries.map((entry) => entry.id),
                    command === 'prepare'
                        ? document.entries.map((entry) => entry.id)
                        : ['admin']
                )
                assert.deepEqual(
                    snapshot(root, ['dist/app.css', '.tx/types/app']),
                    kept,
                    command
                )
            }
            assert.match(
                fs.readFileSync(path.join(root, 'dist/admin.css'), 'utf8'),
                /\.m-3/u
            )
            const both = await tx(
                [
                    'check',
                    '--entry',
                    'admin',
                    '--entry',
                    'app',
                    '--format',
                    'json',
                ],
                root
            )
            assert.deepEqual(
                documentOf(both.out).entries.map((entry) => entry.id),
                ['admin', 'app']
            )
        })

        test('an unknown entry names the known entries and the nearest; usage errors exit 2', async () => {
            const root = projectOn(edge)
            const typo = await tx(['check', '--entry', 'admn'], root)
            assert.equal(typo.code, 1)
            assert.equal(
                typo.out,
                [
                    'tx.config.ts: error TX0001: unknown entry admn',
                    'tx.config.ts: fix TX0001: Did you mean admin? Use one of: app, admin.',
                    'tx: 1 error, 0 warnings',
                    '',
                ].join('\n')
            )
            documentOf(
                (
                    await tx(
                        ['check', '--entry', 'admn', '--format', 'json'],
                        root
                    )
                ).out
            )
            assert.equal((await tx(['check', '--bogus'], root)).code, 2)
            const format = await tx(['check'], root, { TX_FORMAT: 'xml' })
            assert.equal(format.code, 2)
            assert.match(
                format.err,
                /TX_FORMAT=xml is not a format; use pretty, line or json/u
            )
        })
    })

describe('tx check --explain <class> on Tailwind 4.3.5 (the session answers, the CLI renders)', () => {
    test(
        'answers per entry after a clean check; explainSkipped after errors',
        { timeout: 240_000 },
        async () => {
            const root = projectOn('4.3.5')
            const args = [
                'check',
                '--explain',
                'p-4',
                '--explain',
                'bgg-blue-500',
                '--explain',
                'm-2',
            ]
            const line = await tx(args, root)
            assert.equal(line.code, 0, line.out)
            const notes = line.out
                .split('\n')
                .filter((item) => item.includes('note:'))
            assert.deepEqual(notes, [
                'tx: note: explain p-4 in app: emitted (tx-style, superset)',
                notes[1],
                'tx: note: explain p-4 in admin: emitted (tx-style, superset)',
                notes[3],
                'tx: note: explain bgg-blue-500 in app: not emitted (not-a-class; nearest bg-blue-500)',
                'tx: note: explain bgg-blue-500 in admin: not emitted (not-a-class; nearest bg-blue-500)',
                'tx: note: explain m-2 in app: not emitted (other-entry: admin)',
                'tx: note: explain m-2 in admin: emitted (tx-style, superset)',
                notes[8],
            ])
            assert.match(
                notes[1]!,
                /^src\/app\/card\.ts:3:\d+: note: p-4 tx-style$/u
            )
            assert.match(
                notes[3]!,
                /^src\/admin\/panel\.ts:5:\d+: note: p-4 tx-style$/u
            )
            assert.match(
                notes[8]!,
                /^src\/admin\/panel\.ts:4:\d+: note: m-2 tx-style$/u
            )
            assert.equal(
                fs.existsSync(path.join(root, 'dist')),
                false,
                'explain writes nothing more'
            )

            const json = documentOf(
                (await tx([...args, '--format', 'json'], root)).out
            ) as unknown as {
                explain: {
                    class: string
                    entries: {
                        id: string
                        reason: string
                        origins: { location: { file: string } }[]
                    }[]
                }[]
            }
            assert.deepEqual(
                json.explain.map((answer) => [
                    answer.class,
                    answer.entries.map(
                        (entry) => `${entry.id}:${entry.reason}`
                    ),
                ]),
                [
                    ['p-4', ['app:tx-style', 'admin:tx-style']],
                    ['bgg-blue-500', ['app:not-a-class', 'admin:not-a-class']],
                    ['m-2', ['app:other-entry', 'admin:tx-style']],
                ]
            )
            assert.equal(
                json.explain[0]!.entries[0]!.origins[0]!.location.file,
                'src/app/card.ts'
            )

            fs.writeFileSync(path.join(root, 'src/app/card.ts'), card('p-nope'))
            const failed = await tx(
                ['check', '--explain', 'p-4', '--format', 'json'],
                root
            )
            assert.equal(failed.code, 1)
            const skipped = JSON.parse(failed.out)
            assert.deepEqual(schemaErrors(skipped), [])
            assert.deepEqual(skipped.explainSkipped, {
                reason: 'errors',
                entries: ['app'],
            })
            assert.equal(skipped.explain, undefined)
            assert.match(
                (await tx(['check', '--explain', 'p-4'], root)).out,
                /\ntx: note: explain skipped: entry app has errors\ntx: 1 error, 1 warning\n$/u
            )
        }
    )
})
