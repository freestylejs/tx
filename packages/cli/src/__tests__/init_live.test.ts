/**
 * `tx init` through the real session on both Tailwind edges (live tier; getting-started, "Initialize"): a Vite app
 * with `@tailwind-x/core` and the edge's Tailwind installed is scaffolded and prepared (`.tx/env.d.ts` exists and the
 * tsconfig includes it, so TX0009 has nothing to say), `tx prepare` then succeeds over the config init wrote, and a
 * rerun stops at the existing config. Without Tailwind installed, the real preparation fails, the scaffold stays and
 * init exits 0. Needs the facade's `dist` (`@tailwind-x/core/config` is imported by the config the user-code host runs).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Session } from '@tailwind-x/session'
import {
    type Edge,
    edgeProject,
    linkPackage,
    tempProject,
} from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { PREPARE_POSTINSTALL } from '../commands/init/project_script.ts'
import { CliProgram } from '../program.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const FACADE = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../core'
)

const APP = {
    'package.json':
        '{\n  "name": "app",\n  "private": true,\n  "type": "module",\n  "devDependencies": { "vite": "^8.0.0" },\n  "scripts": { "build": "tsc -b && vite build" }\n}\n',
    'tsconfig.json':
        '{\n  "files": [],\n  "references": [{ "path": "./tsconfig.app.json" }]\n}\n',
    'tsconfig.app.json':
        '{\n  // create-vite\n  "compilerOptions": { "strict": true },\n  "include": ["src"]\n}\n',
    'src/card.ts': `import { tx } from '@tailwind-x/core'\n\nexport const card = tx.style({ padding: 'p-4' })\n`,
}

async function tx(args: readonly string[], cwd: string) {
    const out: string[] = []
    const err: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => err.push(text),
        },
        cwd,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(args)
    return { code, out: out.join(''), err: err.join('') }
}

for (const edge of EDGES)
    describe(`tx init on Tailwind ${edge}`, { timeout: 120_000 }, () => {
        test('scaffolds and prepares a Vite app; tx prepare then succeeds; a rerun is TX0001', async () => {
            const root = edgeProject(edge, APP)
            linkPackage(root, '@tailwind-x/core', FACADE)
            const run = await tx(['init'], root)
            assert.equal(run.code, 0, run.out + run.err)
            assert.match(run.out, /\ntypes prepared in \.tx\/\n/u, run.out)
            assert.doesNotMatch(run.out, /TX0009|types not prepared/u)
            assert.ok(fs.existsSync(path.join(root, '.tx/env.d.ts')))
            assert.equal(
                fs.readFileSync(path.join(root, 'tsconfig.app.json'), 'utf8'),
                '{\n  // create-vite\n  "compilerOptions": { "strict": true },\n  "include": ["src", ".tx/env.d.ts"]\n}\n'
            )
            const manifest = JSON.parse(
                fs.readFileSync(path.join(root, 'package.json'), 'utf8')
            )
            assert.equal(manifest.scripts.postinstall, PREPARE_POSTINSTALL)
            assert.equal(manifest.scripts.build, 'tsc -b && vite build')
            const prepared = await tx(['prepare', '--format', 'line'], root)
            assert.equal(prepared.code, 0, prepared.out + prepared.err)
            assert.equal(prepared.out, 'tx: ok\n')
            const again = await tx(['init'], root)
            assert.equal(again.code, 1)
            assert.match(
                again.err,
                /error TX0001: tx\.config\.ts already exists/u
            )
        })
    })

describe(
    'tx init preserves the stylesheet reset policy',
    { timeout: 180_000 },
    () => {
        const layer = '@layer theme, base, components, utilities;\n'
        test.each([
            [
                'double-quoted split',
                layer +
                    '@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);\n',
                false,
            ],
            [
                'single-quoted split',
                layer +
                    "@import 'tailwindcss/theme.css' layer(theme);\n@import 'tailwindcss/utilities.css' layer(utilities);\n",
                false,
            ],
            [
                'split aliases',
                layer +
                    "@import 'tailwindcss/theme' layer(theme);\n@import 'tailwindcss/utilities' layer(utilities);\n",
                false,
            ],
            [
                'intentional Preflight',
                layer +
                    '@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/preflight.css" layer(base);\n@import "tailwindcss/utilities.css" layer(utilities);\n',
                true,
            ],
            ['full import', '@import "tailwindcss";\n', true],
            ['imported split', '@import "./tailwind-base";\n', false],
            [
                'relative package split',
                layer +
                    '@import "../node_modules/tailwindcss/theme.css" layer(theme);\n@import "../node_modules/tailwindcss/utilities.css" layer(utilities);\n',
                false,
            ],
            ['index stylesheet', '@import "tailwindcss/index.css";\n', true],
            ['index alias', '@import "tailwindcss/index";\n', true],
        ] as const)(
            '%s remains byte-identical and emits the same reset policy',
            async (_name, css, reset) => {
                const root = edgeProject('4.0.0', {
                    ...APP,
                    'src/styles.css': css,
                    'src/tailwind-base.css':
                        layer +
                        "@import 'tailwindcss/theme.css' layer(theme);\n@import 'tailwindcss/utilities.css' layer(utilities);\n",
                    'tx.config.ts':
                        'export default { entries: { app: { css: "./src/styles.css", include: ["./src/**/*.ts"], output: "./tx-build/styles.css" } } }',
                })
                linkPackage(root, '@tailwind-x/core', FACADE)
                const build = async () => {
                    const result = await tx(['build', '--format', 'json'], root)
                    assert.equal(result.code, 0, result.out + result.err)
                    return fs.readFileSync(
                        path.join(root, 'tx-build/styles.css'),
                        'utf8'
                    )
                }
                const before = await build()
                assert.equal(/box-sizing:\s*border-box/u.test(before), reset)
                fs.rmSync(path.join(root, 'tx.config.ts'))
                const run = await tx(['init'], root)
                assert.equal(run.code, 0, run.out + run.err)
                assert.equal(
                    fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8'),
                    css
                )
                const after = await build()
                assert.equal(after, before)
                assert.equal(/box-sizing:\s*border-box/u.test(after), reset)
            }
        )

        test.each([
            '@import "tailwindcss/theme.css";\n',
            "@import 'tailwindcss/utilities';\n",
            '@import "tailwindcss/preflight.css";\n',
            '@import "tailwindcss/unknown.css";\n',
            '@import url("tailwindcss");\n',
            '@tailwind utilities;\n',
            '@import "./missing.css";\n',
            '@import "./cycle.css";\n',
            '@reference "tailwindcss";\n',
            '@import "../node_modules/tailwindcss/theme.css";\n',
        ])(
            'a partial or uncertain import is preserved with advice: %s',
            async (css) => {
                const root = edgeProject('4.0.0', {
                    ...APP,
                    'src/styles.css': css,
                    'src/cycle.css': '@import "./styles.css";\n',
                })
                linkPackage(root, '@tailwind-x/core', FACADE)
                const run = await tx(['init'], root)
                assert.equal(run.code, 0, run.out + run.err)
                assert.equal(
                    fs.readFileSync(path.join(root, 'src/styles.css'), 'utf8'),
                    css
                )
                assert.match(run.out, /left it unchanged/u)
            }
        )
    }
)

describe('tx init without Tailwind installed', { timeout: 120_000 }, () => {
    test('the real preparation fails, the scaffold stays, no package.json is created, and init exits 0', async () => {
        const root = tempProject({})
        linkPackage(root, '@tailwind-x/core', FACADE)
        const run = await tx(['init'], root)
        assert.equal(run.code, 0, run.out + run.err)
        assert.ok(fs.existsSync(path.join(root, 'tx.config.ts')))
        assert.ok(fs.existsSync(path.join(root, 'src/styles.css')))
        assert.equal(fs.existsSync(path.join(root, 'package.json')), false)
        assert.match(
            run.out,
            /\ntypes not prepared:\n {2}\S.*error TX\d{4}: /u,
            run.out
        )
        assert.match(run.out, /Fix the error above, then run `tx prepare`/u)
        assert.match(
            run.out,
            /There is no package\.json, so tx init added no postinstall/u
        )
    })
})
