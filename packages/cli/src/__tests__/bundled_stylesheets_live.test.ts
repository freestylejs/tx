/**
 * A former output a bundler still reads through a stylesheet or a page stays (live tier, both Tailwind edges): one a
 * stylesheet a module imports `@import`s, by its path, through an alias or two stylesheets down, one a Sass partial
 * imports, and one a page's `<link>` names, the entry's or Vite's at the project root. Each goes with the next build once nothing reads it.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Session } from '@tailwind-x/session'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const configText = (output: string) =>
    `export default ${JSON.stringify({
        entries: {
            app: {
                css: './src/app.css',
                include: ['./src/app/**/*.ts', './src/app/**/*.html'],
                output,
            },
        },
        typegen: { output: '.tx' },
    })}\n`

const MODULE = `import { tx } from '@tailwind-x/core/entries/app'\nexport const s = tx.style({ padding: 'p-4' })\n`

async function ok(cwd: string, ...args: string[]): Promise<void> {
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
    }).run([...args, '--format', 'line'])
    assert.equal(code, 0, out.join(''))
}

/** How the output is read: the module's import, the files that lead to it, and those files once they no longer do. */
interface Reading {
    readonly name: string
    readonly imports: string | null
    readonly files: Readonly<Record<string, string>>
    readonly cleared: Readonly<Record<string, string>>
}

const READINGS: readonly Reading[] = [
    {
        name: 'a stylesheet the module imports, by its path',
        imports: './global.css',
        files: { 'src/app/global.css': '@import "../../out/app.css";\n' },
        cleared: {},
    },
    {
        name: 'a stylesheet the module imports, through an alias',
        imports: './global.css',
        files: { 'src/app/global.css': '@import "@styles/app.css";\n' },
        cleared: {},
    },
    {
        name: 'two stylesheets down',
        imports: './global.css',
        files: {
            'src/app/global.css': '@import "./tokens.css" layer(base);\n',
            'src/app/tokens.css': "@import url('../../out/app.css');\n",
        },
        cleared: {},
    },
    {
        name: 'a Sass partial',
        imports: './main.scss',
        files: {
            'src/app/main.scss': "@use 'tokens';\n",
            'src/app/_tokens.scss': '@import "../../out/app.css";\n',
        },
        cleared: {},
    },
    {
        name: 'a page the entry scans',
        imports: null,
        files: {
            'src/app/index.html':
                '<link href="/out/app.css" rel="stylesheet">\n<div class="p-4"></div>\n',
        },
        cleared: { 'src/app/index.html': '<div class="p-4"></div>\n' },
    },
    {
        name: 'Vite’s page at the project root, which no entry scans',
        imports: null,
        files: {
            'index.html': '<link rel="stylesheet" href="./out/app.css">\n',
        },
        cleared: { 'index.html': '<!doctype html>\n' },
    },
]

const write = (root: string, file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
}

const outputs = (root: string): string[] =>
    fs.existsSync(path.join(root, 'out'))
        ? fs.readdirSync(path.join(root, 'out')).sort()
        : []

for (const edge of EDGES)
    describe(
        `stylesheets a bundler reads on Tailwind ${edge}`,
        { timeout: 300_000 },
        () => {
            test('a former output a stylesheet or a page leads a bundler to stays, and goes once none does', async () => {
                for (const { name, imports, files, cleared } of READINGS) {
                    const root = fs.realpathSync(
                        edgeProject(edge, {
                            '.git/HEAD': 'ref: refs/heads/main\n',
                            'tx.config.ts': configText('./out/app.css'),
                            'src/app.css': '@import "tailwindcss";\n',
                            'src/app/a.ts': MODULE,
                        })
                    )
                    await ok(root, 'build')
                    for (const [file, text] of Object.entries(files))
                        write(root, file, text)
                    if (imports !== null)
                        write(
                            root,
                            'src/app/a.ts',
                            `import '${imports}'\n${MODULE}`
                        )
                    write(root, 'tx.config.ts', configText('./new/app.css'))
                    await ok(root, 'build')
                    await ok(root, 'build')
                    assert.deepEqual(outputs(root), ['app.css'], name)
                    write(root, 'src/app/a.ts', MODULE)
                    for (const [file, text] of Object.entries(cleared))
                        write(root, file, text)
                    await ok(root, 'build')
                    assert.deepEqual(outputs(root), [], name)
                }
            })
        }
    )
