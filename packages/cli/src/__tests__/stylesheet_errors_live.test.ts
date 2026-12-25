/**
 * A CSS error of the project is TX1402 at the stylesheet Tailwind was reading, for `tx check`, `tx build` and `tx
 * prepare`, in every format and on every supported Tailwind line: the entry or a file it imports, with the line when
 * that Tailwind names one (4.2+), else the file, named in the fix too.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { Session } from '@tailwind-x/session'
import { type Edge, edgeProject, type ProjectFiles } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.1.10', '4.2.4', '4.3.3', '4.3.5']
const NAMES_LINES: ReadonlySet<Edge> = new Set(['4.2.4', '4.3.3', '4.3.5'])

const UNCLOSED = '\n\n@theme {\n  --color-x: red;\n'

interface Reported {
    readonly code: string
    readonly message: string
    readonly location: {
        readonly file: string
        readonly line: number
        readonly column: number
    }
    readonly fix?: string
}

function project(edge: Edge, files: ProjectFiles): string {
    return fs.realpathSync(
        edgeProject(edge, {
            'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
            'src/card.ts': `import { tx } from '@tailwind-x/core'\nexport const card = tx.style({ padding: 'p-4' })\n`,
            ...files,
        })
    )
}

async function tx(cwd: string, ...args: string[]) {
    const out: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => out.push(text),
        },
        cwd,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(args)
    return { code, out: out.join('') }
}

async function reported(root: string, command = 'check'): Promise<Reported> {
    const run = await tx(root, command, '--format', 'json')
    assert.equal(run.code, 1, run.out)
    const { diagnostics } = JSON.parse(run.out) as {
        diagnostics: readonly Reported[]
    }
    assert.equal(diagnostics.length, 1, run.out)
    return diagnostics[0]!
}

for (const edge of EDGES)
    describe(`CSS errors on Tailwind ${edge}`, { timeout: 180_000 }, () => {
        test('an unclosed block in the entry is located in it', async () => {
            const root = project(edge, {
                'src/styles.css': `@import "tailwindcss";${UNCLOSED}`,
            })
            for (const command of ['check', 'build', 'prepare']) {
                const item = await reported(root, command)
                assert.equal(item.code, 'TX1402')
                assert.match(item.message, /^Missing closing \} at @theme/u)
                assert.equal(item.location.file, 'src/styles.css')
                if (NAMES_LINES.has(edge)) {
                    assert.equal(item.location.line, 3)
                    assert.equal(item.fix, undefined)
                } else {
                    assert.equal(item.location.line, 1)
                    assert.match(item.fix ?? '', /src\/styles\.css/u)
                }
            }
            const line = NAMES_LINES.has(edge) ? 3 : 1
            const run = await tx(root, 'check', '--format', 'line')
            assert.match(
                run.out,
                new RegExp(
                    `^src/styles\\.css:${line}:1: error TX1402: Missing closing`,
                    'mu'
                )
            )
        })

        test('an error in an imported file is located there, with a plugin in the entry too', async () => {
            const root = project(edge, {
                'src/styles.css':
                    '@import "tailwindcss";\n@import "./parts/theme.css";\n@plugin "./plugin.mjs";\n@utility fine {\n  color: red;\n}\n',
                'src/parts/theme.css': `@import "./more.css";\n`,
                'src/parts/more.css': `.a { color: red; }${UNCLOSED}`,
                'src/plugin.mjs':
                    'export default ({ addUtilities }) => addUtilities({ ".p-own": { padding: "1px" } })\n',
            })
            const item = await reported(root)
            assert.equal(item.location.file, 'src/parts/more.css')
            assert.equal(item.location.line, NAMES_LINES.has(edge) ? 3 : 1)
        })

        test('an error Tailwind finds after it parsed, and an import it cannot find', async () => {
            const named = project(edge, {
                'src/styles.css':
                    '@import "tailwindcss";\n@import "./base.css";\n',
                'src/base.css': '@utility 9x {\n  color: red;\n}\n',
            })
            const invalid = await reported(named)
            assert.equal(invalid.code, 'TX1402')
            assert.equal(invalid.location.file, 'src/base.css', invalid.message)
            assert.match(invalid.fix ?? '', /error in src\/base\.css;/u)
            // Alone, the stylesheet fails with another error: it lacks what the rest of the entry gives it.
            for (const base of [
                '.a {\n  @apply not-a-utility;\n}\n',
                '@import "./more.css";\n',
            ]) {
                const apply = project(edge, {
                    'src/styles.css':
                        '@import "tailwindcss";\n@import "./theme.css";\n@import "./base.css";\n.mine { @apply p-4; }\n',
                    'src/theme.css':
                        '@theme { --color-brand: red; }\n@utility card { color: red; }\n',
                    'src/base.css': `.b { @apply bg-brand card; }\n${base}`,
                    'src/more.css': '.c { @apply p-4z; }\n',
                })
                const unknown = await reported(apply)
                assert.equal(unknown.code, 'TX1402')
                assert.equal(
                    unknown.location.file,
                    base.startsWith('@') ? 'src/more.css' : 'src/base.css'
                )
                assert.match(
                    unknown.fix ?? '',
                    /^Fix the error in src\/(?:base|more)\.css;/u
                )
            }
            const missing = project(edge, {
                'src/styles.css':
                    '@import "tailwindcss";\n@import "./parts/a.css";\n',
                'src/parts/a.css': '@import "./none.css";\n',
            })
            const item = await reported(missing)
            assert.equal(item.location.file, 'src/parts/a.css')
            assert.match(item.message, /none\.css/u)
        })

        test('of two stylesheets in one directory, the one that brings in what is missing, however it does, where it does', async () => {
            for (const statement of [
                '@import "./missing.css";\n',
                "@import './missing.css' layer(base)",
                '@import "./missing.css"',
                '@reference "./missing.css";\n',
                '@reference\n"./missing.css"',
                '@media print {\n@import "./missing.css";\n}\n',
            ]) {
                const root = project(edge, {
                    'src/styles.css':
                        '@import "tailwindcss";\n@import "./buttons.css";\n',
                    'src/buttons.css': `/* @import "./missing.css"; */\n\n${statement}`,
                })
                const { location, message } = await reported(root)
                assert.match(message, /missing\.css/u)
                assert.deepEqual(
                    [location.file, location.line],
                    [
                        'src/buttons.css',
                        3 + (statement.startsWith('@media') ? 1 : 0),
                    ],
                    statement
                )
            }
        })

        test('a module that fails is located at the stylesheet that brings it in, whenever it fails', async () => {
            for (const [statement, files, reason] of [
                [
                    '@plugin "./haze.mjs";',
                    {
                        'src/haze.mjs':
                            'export default () => { throw new Error("no haze") }\n',
                    },
                    /no haze/u,
                ],
                [
                    '@plugin "./haze.mjs";',
                    {
                        'src/haze.mjs':
                            'throw new Error("no haze")\nexport default () => {}\n',
                    },
                    /no haze/u,
                ],
                [
                    "@plugin './haze.mjs' {\n  tone: soft;\n}",
                    {
                        'src/haze.mjs':
                            'import "./gone.mjs"\nexport default () => {}\n',
                    },
                    /gone\.mjs/u,
                ],
                ['@plugin "./gone.mjs";', {}, /gone\.mjs/u],
                [
                    '@config "./haze.config.mjs";',
                    { 'src/haze.config.mjs': 'throw new Error("no haze")\n' },
                    /no haze/u,
                ],
            ] as const satisfies readonly [string, ProjectFiles, RegExp][]) {
                const root = project(edge, {
                    'src/styles.css':
                        '@import "tailwindcss";\n@import "./buttons.css";\n@plugin "./fine.mjs";\n.a { color: red; }\n',
                    'src/buttons.css': `.b { color: red; }\n${statement}\n`,
                    'src/fine.mjs': 'export default () => {}\n',
                    ...files,
                })
                const { code, location, message } = await reported(root)
                assert.equal(code, 'TX1402')
                assert.match(message, reason)
                assert.deepEqual(
                    [location.file, location.line],
                    ['src/buttons.css', 2],
                    statement
                )
            }
        })

        test('of several modules, the one that fails is located, whatever it needs of the others', async () => {
            const gives =
                'export default { handler() {}, config: { theme: { extend: { haze: { soft: "1px" } } } } }\n'
            const throws = (when: string) =>
                `({ theme }) => { if (${when}) throw new Error("no haze") }`
            const needs = throws('theme("haze.soft") === "1px"')
            for (const haze of [
                `export default ${throws('true')}\n`,
                `export default ${needs}\n`,
                `export default { handler: ${needs} }\n`,
                `const plugin = () => ({ handler: ${needs}, config: {} })\nexport default Object.assign(plugin, { __isOptionsFunction: true })\n`,
            ])
                for (const given of ['buttons', 'presets'] as const) {
                    const gone = '@plugin "./gives.mjs";\n'
                    const root = project(edge, {
                        'src/styles.css':
                            '@import "tailwindcss";\n@plugin "./fine.mjs";\n@import "./presets.css";\n@import "./buttons.css";\n',
                        'src/presets.css':
                            given === 'presets' ? gone : '.p { color: red; }\n',
                        'src/buttons.css': `/* @plugin "./haze.mjs"; */\n${given === 'buttons' ? gone : '\n'}.b { color: red; }\n@plugin "./haze.mjs";\n@plugin "./fine.mjs" {\n  tone: soft;\n}\n`,
                        'src/fine.mjs':
                            'export default Object.assign(() => ({ handler() {}, config: {} }), { __isOptionsFunction: true })\n',
                        'src/gives.mjs': gives,
                        'src/haze.mjs': haze,
                    })
                    const item = await reported(root)
                    assert.match(item.message, /no haze/u)
                    assert.deepEqual(
                        [item.location.file, item.location.line],
                        ['src/buttons.css', 4],
                        haze
                    )
                }
        })

        test('of one plugin brought in twice, the statement whose options fail is located', async () => {
            const root = project(edge, {
                'src/styles.css':
                    '@import "tailwindcss";\n@import "./buttons.css";\n',
                'src/buttons.css':
                    '@plugin "./palette.mjs" {\n  tone: neutral;\n}\n.b { color: red; }\n@plugin "./palette.mjs" {\n  tone: retired;\n}\n',
                'src/palette.mjs':
                    'const plugin = (options = {}) => ({ handler() { if (options.tone === "retired") throw new Error("Unsupported palette tone") }, config: {} })\nexport default Object.assign(plugin, { __isOptionsFunction: true })\n',
            })
            const item = await reported(root)
            assert.match(item.message, /Unsupported palette tone/u)
            assert.deepEqual(
                [item.location.file, item.location.line],
                ['src/buttons.css', 5]
            )
        })

        test('of one plugin brought in across stylesheets, the statement whose options fail is located', async () => {
            const good = '@plugin "./palette.mjs" { tone: neutral; }\n'
            const bad = '@plugin "./palette.mjs" { tone: retired; }\n'
            for (const entry of [
                '@import "./retired.css";\n' + good,
                good + '@import "./retired.css";\n',
            ]) {
                const root = project(edge, {
                    'src/styles.css': '@import "tailwindcss";\n' + entry,
                    'src/retired.css': '/* unsupported tone */\n\n' + bad,
                    'src/palette.mjs':
                        'const plugin = (options = {}) => ({ handler() { if (options.tone === "retired") throw new Error("Unsupported palette tone") }, config: {} })\nexport default Object.assign(plugin, { __isOptionsFunction: true })\n',
                })
                const item = await reported(root)
                assert.equal(item.code, 'TX1402')
                assert.match(item.message, /Unsupported palette tone/u)
                assert.deepEqual(
                    [item.location.file, item.location.line],
                    ['src/retired.css', 3]
                )
            }
        })

        test('a module Tailwind itself refuses is located among the others', async () => {
            const root = project(edge, {
                'src/styles.css':
                    '@import "tailwindcss";\n@import "./buttons.css";\n',
                'src/buttons.css':
                    '@plugin "./fine.mjs";\n@plugin "./plain.mjs" {\n  tone: soft;\n}\n@plugin "./fine.mjs";\n',
                'src/fine.mjs': 'export default () => {}\n',
                'src/plain.mjs': 'export default () => {}\n',
            })
            const item = await reported(root)
            assert.match(item.message, /options/u)
            assert.deepEqual(
                [item.location.file, item.location.line],
                ['src/buttons.css', 2]
            )
        })

        test('an edit that breaks a stylesheet of a live session is located, and its repair commits', async () => {
            const root = project(edge, {
                'src/styles.css':
                    '@import "tailwindcss";\n@import "./part.css";\n',
                'src/part.css': '.a { color: red; }\n',
            })
            const part = path.join(root, 'src/part.css')
            const session = await Session.start({ root, css: 'served' })
            try {
                await session.apply([])
                fs.writeFileSync(part, UNCLOSED)
                await assert.rejects(
                    session.apply([{ file: part, kind: 'change' }]),
                    (error: unknown) =>
                        error instanceof TxError &&
                        error.diagnostic.location?.file === part
                )
                fs.writeFileSync(part, '.b { color: red; }\n')
                await session.apply([{ file: part, kind: 'change' }])
                assert.match(session.css('app'), /\.b/u)
            } finally {
                await session.dispose()
            }
        })
    })
