/** A linking app keeps the library's authored CSS, including theme fallbacks (library reference F). */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Session } from '@tailwind-x/session'
import { ChromiumWitness, edgeProject, type Edge } from '@tailwind-x/testkit'
import { afterAll, beforeAll, describe, test } from 'vitest'
import { CliProgram } from '../program.ts'
import { configuredPackage } from './support/package_config.ts'

const SOURCE = `import { tx } from '@tailwind-x/core'
export const s = tx.style({ padding: 'p-4' })
export const card = tx.className(s)
`
let browser: ChromiumWitness
beforeAll(async () => {
    browser = await ChromiumWitness.launch()
})
afterAll(async () => {
    await browser?.close()
})
const FILES = {
    'package.json': JSON.stringify({
        name: '@acme/authored',
        version: '1.0.0',
        type: 'module',
        dependencies: { '@tailwind-x/runtime': '^0.0.0' },
    }),
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }`,
    'src/card.ts': SOURCE,
    'src/styles.css': `@import "./extra.css";
@import "tailwindcss";
@theme { --color-acme: #abcdef; }
.theme-read { color: var(--color-acme); font-weight: var(--font-weight-bold); }
.applied { @apply mt-7; }
`,
    'src/extra.css': `@layer base { .library-base { border-top: 13px solid; } }
@layer utilities { .library-own { outline-width: 7px; } }
@keyframes library-spin { to { transform: rotate(1turn); } }
@font-face { font-family: "Library"; src: url("data:font/woff2;base64,AA=="); }
`,
}

async function packageAt(root: string) {
    const output: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        cwd: root,
        env: {},
        isTTY: false,
        io: {
            stdout: (text) => output.push(text),
            stderr: (text) => output.push(text),
        },
        startSession: (options) => Session.start(options),
    }).run(configuredPackage(root, { precompiled: 'out' }))
    return { code, output: output.join('') }
}

for (const edge of ['4.0.0', '4.3.5'] satisfies readonly Edge[])
    describe(
        `authored library CSS on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('keeps an external stylesheet import when it is the only authored output', async () => {
                const root = edgeProject(edge, {
                    ...FILES,
                    'src/styles.css':
                        '@import url("https://fonts.example/library.css");\n@import "tailwindcss";\n',
                })
                const run = await packageAt(root)
                assert.equal(run.code, 0, run.output)
                const file = path.join(
                    root,
                    'out/.tx-source/app/foundation.authored.css'
                )
                assert.ok(
                    fs.existsSync(file),
                    'the authored import must have a companion'
                )
                assert.match(
                    fs.readFileSync(file, 'utf8'),
                    /fonts\.example\/library\.css/u
                )
            })
            test('keeps authored layers, keyframes, imported rules, apply and variable fallbacks', async () => {
                const root = edgeProject(edge, FILES)
                const run = await packageAt(root)
                assert.equal(run.code, 0, run.output)
                const companion = fs.readFileSync(
                    path.join(
                        root,
                        'out/.tx-source/app/foundation.authored.css'
                    ),
                    'utf8'
                )
                const failures: string[] = []
                for (const pattern of [
                    /\.library-base/u,
                    /\.library-own/u,
                    /@keyframes library-spin/u,
                    /@font-face/u,
                    /\.applied/u,
                    /var\(--color-acme,\s*#abcdef\)/u,
                    /var\(--font-weight-bold,\s*700\)/u,
                ])
                    if (!pattern.test(companion))
                        failures.push(`missing ${pattern}`)
                assert.doesNotMatch(
                    companion,
                    /box-sizing:\s*border-box|@property --tw-|\.p-4\s*\{/u
                )
                assert.deepEqual(failures, [], companion)
                const properties = [
                    'color',
                    'font-weight',
                    'margin-top',
                    'border-top-width',
                    'outline-width',
                ]
                const rendered = await browser.computed(
                    companion,
                    [
                        {
                            id: 'library',
                            className:
                                'theme-read applied library-base library-own',
                        },
                    ],
                    properties
                )
                assert.deepEqual(rendered.library, {
                    color: 'rgb(171, 205, 239)',
                    'font-weight': '700',
                    'margin-top': '28px',
                    'border-top-width': '13px',
                    'outline-width': '7px',
                })
                const overridden = await browser.computed(
                    `${companion}\n:root { --color-acme: #123456; }`,
                    [{ id: 'library', className: 'theme-read' }],
                    ['color']
                )
                assert.equal(overridden.library!.color, 'rgb(18, 52, 86)')
            })

            test('refuses authored token reads before publication, including a read through a theme value', async () => {
                const root = edgeProject(edge, {
                    ...FILES,
                    'src/card.ts': `import { tx } from '@tailwind-x/core'
export const tokens = tx.defineTokens({ color: { brand: tx.token() } })
export const theme = tx.createTheme(tokens, { color: { brand: ['#ff0000', '#0000ff'] } }, { root: true })
export const s = tx.style({ backgroundColor: 'bg-brand' })
`,
                    'src/styles.css': `@import "tailwindcss";
@theme { --color-indirect: var(--color-brand); }
.illegal { color: var(--color-indirect); }
`,
                })
                const run = await packageAt(root)
                assert.equal(run.code, 1, run.output)
                assert.match(run.output, /TX1601/u)
                assert.match(run.output, /--color-brand/u)
                assert.equal(fs.existsSync(path.join(root, 'out')), false)
            })
        }
    )
