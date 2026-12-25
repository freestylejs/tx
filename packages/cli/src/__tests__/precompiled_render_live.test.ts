/**
 * Live tier, Chromium: a library packaged with `tx package` (its precompiled target), built
 * into a TX-free app by plain Vite (no TX plugin), renders exactly as Tailwind's own CSS renders the intended class
 * lists, on both edges. The app bundles the precompiled JavaScript (the runtime merge included) and the foundation and
 * module CSS it imports; the control is Tailwind's build of the same class lists.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Session } from '@tailwind-x/session'
import {
    ChromiumWitness,
    type Edge,
    edgeProject,
    linkPackage,
    tailwindBuild,
    tempProject,
} from '@tailwind-x/testkit'
import { build, defaultClientConditions } from 'vite'
import { afterAll, beforeAll, describe, test } from 'vitest'
import { CliProgram } from '../program.ts'
import { configuredPackage } from './support/package_config.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const RUNTIME = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../runtime'
)

const LIBRARY = {
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/card.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({
    base: { padding: 'p-6', color: 'text-slate-700' },
    on: { backgroundColor: 'bg-sky-100' },
})
export const roomy = tx.style({ padding: 'p-10' })
export const card = (on: boolean) => tx.className(styles.base, on && styles.on)
export const pick = (xstyle?: unknown) => tx.className(styles.base, xstyle)
`,
    'src/badge.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { margin: 'mt-4', borderRadius: 'rounded-lg', backgroundColor: 'bg-amber-200' } })
export const badge = tx.className(styles.base)
`,
    'src/index.ts': `export { card, pick, roomy } from './card.js'\nexport { badge } from './badge.js'\n`,
    'package.json': JSON.stringify({
        name: '@acme/ui',
        version: '1.0.0',
        type: 'module',
        main: './dist/tx/.tx-source/app/src/index.js',
        dependencies: { '@tailwind-x/runtime': '^1.0.0' },
    }),
}

/** Each element: its id, how the app computes its class from the library, and Tailwind's class list for it. */
const ELEMENTS = [
    { id: 'off', control: 'p-6 text-slate-700' },
    { id: 'on', control: 'p-6 text-slate-700 bg-sky-100' },
    { id: 'roomy', control: 'p-10 text-slate-700' },
    { id: 'badge', control: 'mt-4 rounded-lg bg-amber-200' },
] as const

const PROPERTIES = [
    'padding-top',
    'margin-top',
    'color',
    'background-color',
    'border-top-left-radius',
]

let witness: ChromiumWitness

beforeAll(async () => {
    witness = await ChromiumWitness.launch()
})
afterAll(async () => {
    await witness?.close()
})

async function packageLibrary(edge: Edge): Promise<string> {
    const root = edgeProject(edge, LIBRARY)
    linkPackage(root, '@tailwind-x/runtime', RUNTIME)
    const out: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => out.push(text),
        },
        cwd: root,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(configuredPackage(root, { precompiled: 'dist/tx' }))
    assert.equal(code, 0, out.join(''))
    return root
}

for (const edge of EDGES)
    describe(`a precompiled library in an app without TX, Tailwind ${edge}`, () => {
        test('renders as Tailwind renders the intended class lists', async () => {
            const library = await packageLibrary(edge)
            const app = tempProject({
                'package.json': JSON.stringify({ name: 'app', type: 'module' }),
                'main.js': `import { badge, card, pick, roomy } from '@acme/ui'\nexport const classes = { off: card(false), on: card(true), roomy: pick(roomy), badge }\n`,
            })
            linkPackage(app, '@acme/ui', library)
            await build({
                root: app,
                configFile: false,
                logLevel: 'silent',
                resolve: {
                    conditions: [
                        '@tailwind-x/source',
                        ...defaultClientConditions,
                    ],
                },
                build: {
                    outDir: 'dist',
                    minify: false,
                    lib: {
                        entry: 'main.js',
                        formats: ['es'],
                        fileName: 'main',
                        cssFileName: 'main',
                    },
                },
            })
            const css = fs.readFileSync(path.join(app, 'dist/main.css'), 'utf8')
            assert.match(css, /tx-precompiled @acme\/ui@1\.0\.0/u)
            const { classes } = (await import(
                pathToFileURL(path.join(app, 'dist/main.js')).href
            )) as {
                classes: Record<(typeof ELEMENTS)[number]['id'], string>
            }
            assert.equal(
                classes.roomy.split(' ').includes('p-6'),
                false,
                'the xstyle replaced the padding'
            )
            const control = await tailwindBuild(
                edge,
                '@import "tailwindcss";\n',
                [
                    ...new Set(
                        ELEMENTS.flatMap((element) =>
                            element.control.split(' ')
                        )
                    ),
                ]
            )
            const rendered = await witness.computed(
                css,
                ELEMENTS.map((element) => ({
                    id: element.id,
                    className: classes[element.id],
                })),
                PROPERTIES
            )
            const expected = await witness.computed(
                control,
                ELEMENTS.map((element) => ({
                    id: element.id,
                    className: element.control,
                })),
                PROPERTIES
            )
            assert.deepEqual(rendered, expected)
            assert.notEqual(
                rendered.on!['background-color'],
                rendered.off!['background-color']
            )
        }, 240_000)
    })
