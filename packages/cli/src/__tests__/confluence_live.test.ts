/**
 * Live tier, Chromium (session and CLI half): the confluence library (testkit `libraryProject`) packaged
 * with `tx package` for both targets renders in a linked TX app and in a TX-free app exactly as raw Tailwind renders the
 * same class lists, on both edges, with no prefix and with prefix `tw`. Every case is styled, so equality is not
 * vacuous.
 * - The TX-free app is plain Vite (no TX plugin), bundling the precompiled JavaScript and the CSS it imports.
 * - The linked app's CSS is its own session's build: the classes the selected shards apply, compiled by the app's
 *   Tailwind. A host drops the library's precompiled CSS there (hosts' tests).
 * - Both pages render the class names the library's precompiled JavaScript computes (`confluenceProps(true)`).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Session } from '@tailwind-x/session'
import {
    CONFLUENCE_HOVER,
    CONFLUENCE_PROPERTIES,
    CONFLUENCE_VARIANT,
    ChromiumWitness,
    type ComputedStyles,
    confluenceBody,
    confluenceClasses,
    type Edge,
    edgeProject,
    LIBRARY_NAME,
    libraryProject,
    linkPackage,
    tailwindBuild,
    tempProject,
} from '@tailwind-x/testkit'
import { build, defaultClientConditions } from 'vite'
import { afterAll, beforeAll, describe, test } from 'vitest'
import { CliProgram } from '../program.ts'
import { configuredPackage } from './support/package_config.ts'

const RUNTIME = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../runtime'
)

type Rendered = Record<
    string,
    {
        readonly className?: string
        readonly style?: Record<string, string | number>
    }
>

let witness: ChromiumWitness

beforeAll(async () => {
    witness = await ChromiumWitness.launch()
})
afterAll(async () => {
    await witness?.close()
})

/** The entry CSS of the library and of the linked app: Tailwind (prefixed or not) and the library's custom variant. */
const entryCss = (prefix: string | null) =>
    `@import "tailwindcss"${prefix === null ? '' : ` prefix(${prefix})`};\n${CONFLUENCE_VARIANT}\n`

async function tx(args: readonly string[], cwd: string): Promise<void> {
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
    }).run([...args])
    assert.equal(code, 0, out.join(''))
}

/** The library packaged for both targets: `main` at its precompiled view, `txManifest` at its linked index. */
async function packageLibrary(
    edge: Edge,
    prefix: string | null
): Promise<string> {
    const root = libraryProject(edge, { prefix })
    linkPackage(root, '@tailwind-x/runtime', RUNTIME)
    await tx(
        configuredPackage(root, {
            linked: 'dist/tx',
            precompiled: 'dist/precompiled',
        }),
        root
    )
    const manifest = path.join(root, 'package.json')
    fs.writeFileSync(
        manifest,
        JSON.stringify({
            ...JSON.parse(fs.readFileSync(manifest, 'utf8')),
            main: './dist/precompiled/.tx-source/app/src/confluence_view.js',
            txManifest: 'dist/tx/app.txm',
        })
    )
    return root
}

/** A TX-free app built by plain Vite: its CSS (the precompiled foundation and module CSS) and what the view renders. */
async function txFreeApp(
    library: string
): Promise<{ css: string; rendered: Rendered }> {
    const app = tempProject({
        'package.json': JSON.stringify({ name: 'app', type: 'module' }),
        'main.js': `import { confluenceProps } from '${LIBRARY_NAME}'\nexport const rendered = confluenceProps(true)\n`,
    })
    linkPackage(app, LIBRARY_NAME, library)
    await build({
        root: app,
        configFile: false,
        logLevel: 'silent',
        resolve: {
            conditions: ['@tailwind-x/source', ...defaultClientConditions],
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
    const { rendered } = (await import(
        pathToFileURL(path.join(app, 'dist/main.js')).href
    )) as { rendered: Rendered }
    return {
        css: fs.readFileSync(path.join(app, 'dist/main.css'), 'utf8'),
        rendered,
    }
}

/** A TX app linking the library: the CSS its session builds. */
async function linkedAppCss(
    edge: Edge,
    library: string,
    prefix: string | null
): Promise<string> {
    const root = edgeProject(edge, {
        'tx.config.ts': `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'],
        output: './dist/app.css',
      },
    },
    packages: ['${LIBRARY_NAME}'],
    trust: { packageAllowlist: ['${LIBRARY_NAME}'] },
}
`,
        'src/styles.css': entryCss(prefix),
        'src/app.ts': `import { confluenceProps } from '${LIBRARY_NAME}'\nexport const view = confluenceProps\n`,
    })
    linkPackage(root, LIBRARY_NAME, library)
    const session = await Session.start({
        root,
        css: 'served',
        store: 'bypass',
    })
    try {
        const revision = await session.build()
        assert.deepEqual(
            revision.diagnostics.map((item) => item.code),
            []
        )
        return [...revision.entries.values()][0]!.css
    } finally {
        await session.dispose()
    }
}

async function render(
    css: string,
    classes: Readonly<Record<string, string>>,
    styles: Readonly<Record<string, Rendered[string]['style']>> = {}
): Promise<ComputedStyles> {
    const page = await witness.page(
        {
            stylesheets: [css],
            body: confluenceBody(classes, styles),
            hover: CONFLUENCE_HOVER,
        },
        CONFLUENCE_PROPERTIES
    )
    return page.styles
}

for (const edge of ['4.0.0', '4.3.5'] as const satisfies readonly Edge[])
    for (const prefix of [null, 'tw'] as const)
        describe(`the confluence library on Tailwind ${edge}${prefix === null ? '' : `, prefix ${prefix}`}`, () => {
            test('linked and precompiled consumers render as raw Tailwind', async () => {
                const library = await packageLibrary(edge, prefix)
                const precompiled = await txFreeApp(library)
                const classes = Object.fromEntries(
                    Object.entries(precompiled.rendered).map(([id, value]) => [
                        id,
                        value.className ?? '',
                    ])
                )
                const styles = Object.fromEntries(
                    Object.entries(precompiled.rendered).map(([id, value]) => [
                        id,
                        value.style,
                    ])
                )
                const raw = confluenceClasses(prefix)
                const control = await render(
                    await tailwindBuild(
                        edge,
                        entryCss(prefix),
                        Object.values(raw).flatMap((list) => list.split(' '))
                    ),
                    raw
                )
                // Every case is styled: the comparison is not vacuous.
                assert.equal(control.important!['padding-top'], '16px')
                assert.notEqual(
                    control.overlap!['border-top-left-radius'],
                    '0px'
                )
                assert.equal(control.dynamic!['padding-top'], '24px')
                assert.equal(
                    control.customVariant!['text-decoration-line'],
                    'underline'
                )
                assert.deepEqual(
                    await render(precompiled.css, classes, styles),
                    control,
                    'precompiled'
                )
                assert.deepEqual(
                    await render(
                        await linkedAppCss(edge, library, prefix),
                        classes,
                        styles
                    ),
                    control,
                    'linked'
                )
            }, 300_000)
        })
