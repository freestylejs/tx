/**
 * `tx init` over an injected session (getting-started, "Initialize"): the scaffold it writes,
 * what it never touches, and that once the scaffold is written init exits 0 whatever the preparation, the project
 * script or the build scripts say. The real preparation is `init_live.test.ts`.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type TxDiagnostic, TxError } from '@tailwind-x/model'
import type { Session, SessionOptions } from '@tailwind-x/session'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { InitCommand, TEXT_INIT_PARTS } from '../commands/init/init_command.ts'
import { InitTextReporter } from '../commands/init/init_report.ts'
import { PREPARE_POSTINSTALL } from '../commands/init/project_script.ts'
import { CliProgram } from '../program.ts'

type Preparation = (options: SessionOptions) => readonly TxDiagnostic[]

/** A session whose `prepare` answers with `diagnostics`, or throws what `prepare` throws. */
const fakeSession =
    (prepare: Preparation, calls: string[] = []) =>
    (options: SessionOptions): Promise<Session> => {
        calls.push(options.configFile ?? '')
        return Promise.resolve({
            prepare: () =>
                Promise.resolve({
                    diagnostics: prepare(options),
                    entries: ['app'],
                }),
            dispose: () => Promise.resolve(),
        } as unknown as Session)
    }

const ok: Preparation = () => []

async function init(
    root: string,
    startSession: (options: SessionOptions) => Promise<Session>,
    command = new InitCommand()
) {
    const out: string[] = []
    const err: string[] = []
    const code = await new CliProgram(
        {
            version: '0.0.0',
            io: {
                stdout: (text) => out.push(text),
                stderr: (text) => err.push(text),
            },
            cwd: root,
            env: {},
            isTTY: false,
            startSession,
        },
        [command]
    ).run(['init'])
    return { code, out: out.join(''), err: err.join('') }
}

const read = (root: string, name: string) =>
    fs.readFileSync(path.join(root, name), 'utf8')

/** Every file of the project with its bytes. */
function tree(root: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const file of fs.readdirSync(root, { recursive: true })) {
        const name = String(file).split(path.sep).join('/')
        if (fs.statSync(path.join(root, name)).isFile())
            out[name] = read(root, name)
    }
    return out
}

describe('tx init', () => {
    test('a Vite app: the config, the CSS entry, .gitignore, the tsconfig include and the postinstall; types prepared', async () => {
        const manifest =
            '{\n  "name": "app",\n  "private": true,\n  "devDependencies": { "vite": "^8.0.0" },\n  "scripts": { "build": "tsc -b && vite build" }\n}\n'
        const root = tempProject({
            'package.json': manifest,
            'tsconfig.json': '{ "include": ["src"] }\n',
            '.gitignore': 'node_modules',
        })
        const calls: string[] = []
        const run = await init(root, fakeSession(ok, calls))
        assert.equal(run.code, 0, run.err)
        assert.deepEqual(calls, [path.join(root, 'tx.config.ts')])
        assert.equal(
            read(root, 'tx.config.ts'),
            'import { defineConfig } from "@tailwind-x/core/config";\n\nexport default defineConfig({\n  entries: {\n    app: {\n      css: "./src/styles.css",\n      include: ["./src/**/*.{ts,tsx}"],\n      output: "./tx-build/styles.css",\n    },\n  },\n});\n'
        )
        assert.equal(read(root, 'src/styles.css'), '@import "tailwindcss";\n')
        assert.equal(
            read(root, '.gitignore'),
            'node_modules\n\n# tailwind-x\n/.tx/\ntx-build/\n'
        )
        assert.equal(
            read(root, 'tsconfig.json'),
            '{ "include": ["src", ".tx/env.d.ts"] }\n'
        )
        const scripts = JSON.parse(read(root, 'package.json')).scripts
        assert.equal(scripts.postinstall, PREPARE_POSTINSTALL)
        // The build script is never edited: it is advice.
        assert.equal(scripts.build, 'tsc -b && vite build')
        assert.equal(
            run.out,
            [
                `initialized TX project at ${root}`,
                '  created tx.config.ts',
                '  created src/styles.css',
                '  updated .gitignore',
                '  updated tsconfig.json',
                '  updated package.json',
                'types prepared in .tx/',
                'next steps:',
                '  1. Add the Vite plugin: `import tx from "@tailwind-x/core/vite"` and `plugins: [tx()]` in vite.config.ts.',
                '  2. Import ./src/styles.css once from your app entry, for example in src/main.tsx.',
                '  3. Your editor and tsc read the types in .tx/. Dev, build and `tx check` regenerate them; `tx prepare` refreshes them on demand.',
                'advice:',
                '  scripts.build runs tsc before tailwind-x prepares its types; likely needs: "tx prepare && tsc -b && vite build"',
                '',
            ].join('\n')
        )
    })

    test('a failed preparation keeps the scaffold, prints the error and the recovery, and exits 0', async () => {
        const root = tempProject({
            'package.json':
                '{ "name": "app", "private": true, "scripts": { "build": "vite build" } }\n',
        })
        const failure = new TxError(
            'TX1402',
            'Unable to resolve the user Tailwind package: tailwindcss is not installed',
            { suggestedResolution: 'Install tailwindcss in this project.' }
        )
        const run = await init(
            root,
            fakeSession(() => {
                throw failure
            })
        )
        assert.equal(run.code, 0)
        assert.ok(fs.existsSync(path.join(root, 'tx.config.ts')))
        assert.ok(fs.existsSync(path.join(root, 'src/styles.css')))
        assert.match(
            run.out,
            /types not prepared:\n {2}tx\.config\.ts: error TX1402: Unable to resolve the user Tailwind package: tailwindcss is not installed\n {2}tx\.config\.ts: fix TX1402: Install tailwindcss in this project\.\n/u
        )
        assert.match(run.out, /Fix the error above, then run `tx prepare`/u)
        assert.doesNotMatch(run.out, /types prepared in/u)
        // The project script does not depend on the preparation.
        assert.match(run.out, / {2}updated package\.json\n/u)
        // A crash that is not a diagnostic is reported the same way.
        const crashed = await init(
            tempProject({}),
            fakeSession(() => {
                throw new Error('spawn failed')
            })
        )
        assert.equal(crashed.code, 0)
        assert.match(
            crashed.out,
            /types not prepared:\n {2}tx\.config\.ts: error: spawn failed\n/u
        )
        // Blocking diagnostics from the preparation fail it too, without failing init.
        const blocked = await init(
            tempProject({}),
            fakeSession(() => [{ code: 'TX1402', message: 'bad stylesheet' }])
        )
        assert.equal(blocked.code, 0)
        assert.match(
            blocked.out,
            /types not prepared:\n {2}tx\.config\.ts: error TX1402: bad stylesheet\n/u
        )
    })

    test('warnings are printed without failing; TX0009 is left out when the next steps already name its line', async () => {
        const tx0009: TxDiagnostic = {
            code: 'TX0009',
            message:
                "tsconfig.json does not include .tx/env.d.ts, so TypeScript reads tailwind-x without this project's generated types",
            suggestedResolution:
                'Add ".tx/env.d.ts" to the "include" of tsconfig.json.',
        }
        const source =
            '{ "name": "lib", "scripts": { "build": "vite build" } }\n'
        const plain = tempProject({ 'package.json': source })
        const warned = await init(
            plain,
            fakeSession(() => [tx0009])
        )
        assert.equal(warned.code, 0)
        assert.match(
            warned.out,
            /types prepared in \.tx\/\n {2}tx\.config\.ts: warning TX0009: tsconfig\.json does not include/u
        )
        assert.match(
            warned.out,
            /advice:\n {2}package\.json is not "private": true/u
        )
        assert.ok(
            warned.out.includes(`"postinstall": "${PREPARE_POSTINSTALL}"`)
        )
        assert.equal(read(plain, 'package.json'), source)
        assert.doesNotMatch(warned.out, /updated package\.json/u)
        const inherited = tempProject({
            'base.json': '{ "include": ["src"] }\n',
            'tsconfig.json': '{ "extends": "./base.json" }\n',
        })
        const advised = await init(
            inherited,
            fakeSession(() => [tx0009])
        )
        assert.equal(advised.code, 0)
        assert.doesNotMatch(advised.out, /TX0009/u)
        assert.match(
            advised.out,
            /next steps:\n {2}1\. tsconfig\.json takes its "include" from base\.json through extends, so tx init left it unchanged: add "\.tx\/env\.d\.ts" to the "include" of base\.json\./u
        )
        assert.equal(
            read(inherited, 'tsconfig.json'),
            '{ "extends": "./base.json" }\n'
        )
        // An exclude that removes the path: an include line would change nothing, so init writes none.
        const excludes = '{ "include": ["src"], "exclude": [".tx"] }\n'
        const excluded = tempProject({ 'tsconfig.json': excludes })
        const excludedRun = await init(
            excluded,
            fakeSession(() => [tx0009])
        )
        assert.equal(excludedRun.code, 0)
        assert.doesNotMatch(excludedRun.out, /TX0009/u)
        assert.match(
            excludedRun.out,
            /next steps:\n {2}1\. tsconfig\.json excludes \.tx\/env\.d\.ts \("\.tx" in the "exclude" of tsconfig\.json\), and "exclude" filters "include" but not "files", so tx init left it unchanged: add "files": \["\.tx\/env\.d\.ts"\] to tsconfig\.json\./u
        )
        assert.equal(read(excluded, 'tsconfig.json'), excludes)
    })

    test('no package.json and no tsconfig: none is created, and both are advice', async () => {
        const root = tempProject({})
        const run = await init(root, fakeSession(ok))
        assert.equal(run.code, 0)
        assert.equal(fs.existsSync(path.join(root, 'package.json')), false)
        assert.equal(fs.existsSync(path.join(root, 'tsconfig.json')), false)
        assert.match(
            run.out,
            /There is no package\.json, so tx init added no postinstall/u
        )
        assert.match(run.out, /No tsconfig\.json yet: when you add one/u)
        assert.match(run.out, / {2}created \.gitignore\n/u)
    })

    test('a Next app reuses app/globals.css, prepends the Tailwind import when missing, and includes app/', async () => {
        const root = tempProject({
            'package.json':
                '{ "private": true, "dependencies": { "next": "16.0.0" } }\n',
            'app/globals.css': 'body { margin: 0; }\n',
        })
        const run = await init(root, fakeSession(ok))
        assert.equal(run.code, 0)
        assert.equal(
            read(root, 'app/globals.css'),
            '@import "tailwindcss";\nbody { margin: 0; }\n'
        )
        assert.match(
            read(root, 'tx.config.ts'),
            /css: "\.\/app\/globals\.css",\n {6}include: \["\.\/app\/\*\*\/\*\.\{ts,tsx\}"\]/u
        )
        assert.match(run.out, / {2}updated app\/globals\.css\n/u)
        assert.match(run.out, /withTailwindX\(\{\}, \{ config: txConfig \}\)/u)
        assert.match(
            run.out,
            /Keep importing \.\/app\/globals\.css from your root layout\./u
        )
        const imported = tempProject({
            'package.json':
                '{ "private": true, "dependencies": { "next": "16.0.0" } }\n',
            'src/app/globals.css': '@import "tailwindcss";\n',
        })
        await init(imported, fakeSession(ok))
        assert.equal(
            read(imported, 'src/app/globals.css'),
            '@import "tailwindcss";\n'
        )
        assert.match(
            read(imported, 'tx.config.ts'),
            /css: "\.\/src\/app\/globals\.css"/u
        )
    })

    test('an existing tx.config.ts is TX0001 at exit 1 before any question, and nothing is written', async () => {
        const root = tempProject({
            'tx.config.ts': 'export default {}\n',
            'package.json': '{ "private": true }\n',
        })
        const before = tree(root)
        let asked = false
        const command = new InitCommand({
            ...TEXT_INIT_PARTS,
            interfaceFor: (context) => ({
                prompter: {
                    answers: () => {
                        asked = true
                        return Promise.resolve(null)
                    },
                },
                reporter: new InitTextReporter(context.io),
            }),
        })
        const calls: string[] = []
        const run = await init(root, fakeSession(ok, calls), command)
        assert.equal(run.code, 1)
        assert.equal(asked, false)
        assert.deepEqual(calls, [])
        assert.equal(run.out, '')
        assert.match(
            run.err,
            /^tx\.config\.ts:1:1: error TX0001: tx\.config\.ts already exists/u
        )
        assert.deepEqual(tree(root), before)
    })

    test('a cancelled question exits 1 and writes nothing', async () => {
        const root = tempProject({ 'package.json': '{ "private": true }\n' })
        const before = tree(root)
        const command = new InitCommand({
            ...TEXT_INIT_PARTS,
            interfaceFor: (context) => ({
                prompter: { answers: () => Promise.resolve(null) },
                reporter: new InitTextReporter(context.io),
            }),
        })
        const run = await init(root, fakeSession(ok), command)
        assert.equal(run.code, 1)
        assert.equal(run.err, 'tx init cancelled; nothing was written\n')
        assert.deepEqual(tree(root), before)
    })

    test('the answers decide the files: another CSS path, include and output (ignored by its file)', async () => {
        const root = tempProject({
            'styles/app.css': '@import "tailwindcss" source(none);\n',
        })
        const command = new InitCommand({
            ...TEXT_INIT_PARTS,
            interfaceFor: (context) => ({
                prompter: {
                    answers: () =>
                        Promise.resolve({
                            cssPath: './styles/app.css',
                            includePattern: './lib/**/*.ts',
                            outputPath: './public/app.css',
                        }),
                },
                reporter: new InitTextReporter(context.io),
            }),
        })
        const run = await init(root, fakeSession(ok), command)
        assert.equal(run.code, 0)
        assert.equal(
            read(root, 'styles/app.css'),
            '@import "tailwindcss" source(none);\n'
        )
        assert.match(
            read(root, 'tx.config.ts'),
            /css: "\.\/styles\/app\.css",\n {6}include: \["\.\/lib\/\*\*\/\*\.ts"\],\n {6}output: "\.\/public\/app\.css"/u
        )
        assert.equal(
            read(root, '.gitignore'),
            '# tailwind-x\n/.tx/\n/public/app.css\n'
        )
        assert.doesNotMatch(run.out, /styles\/app\.css\n/u)
    })

    test('an answer is written as a string literal: a backslash or a quote reaches the config as typed', async () => {
        const cssPath = String.raw`./styles/a\b "x".css`
        const root = tempProject({
            [cssPath.slice(2)]: '@import "tailwindcss";\n',
        })
        const command = new InitCommand({
            ...TEXT_INIT_PARTS,
            interfaceFor: (context) => ({
                prompter: {
                    answers: () =>
                        Promise.resolve({
                            cssPath,
                            includePattern: './lib/**/*.ts',
                            outputPath: './public/app.css',
                        }),
                },
                reporter: new InitTextReporter(context.io),
            }),
        })
        const run = await init(root, fakeSession(ok), command)
        assert.equal(run.code, 0)
        const written = /\n {6}css: ("(?:[^"\\]|\\.)*"),\n/u.exec(
            read(root, 'tx.config.ts')
        )?.[1]
        assert.equal(JSON.parse(written ?? 'null'), cssPath)
    })
})
