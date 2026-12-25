/**
 * Live tier, Vite and Chromium: a TX app links `@acme/ui`, packaged by `tx package` (linked and
 * precompiled) and installed under its `node_modules`, on both edges. `vite build` ships exactly the selected shards'
 * classes in the app's CSS; the library's marked precompiled CSS the app imports through its JavaScript is replaced by
 * its authored companion (module CSS by nothing), whose theme-variable reads fall back to the library's values; a marker of another release is TX1602. The rendered library
 * components compute as Tailwind's own build of their classes; a dev server rebuilds when the installed release changes.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
    ChromiumWitness,
    type Edge,
    edgeProject,
    tailwindBuild,
} from '@tailwind-x/testkit'
import { createServer } from 'vite'
import { afterAll, beforeAll, describe, test } from 'vitest'
import { viteBuild, viteConfig } from './support/host_builds.ts'
import {
    APP_IMPORT,
    ELEMENTS,
    installedDirectory,
    installLibrary,
    LIBRARY_CSS,
    LINKING,
    type PackedLibrary,
    PROPERTIES,
    packLibrary,
    rulesOf,
    SELECTED,
    UNSELECTED,
    withMarkerVersion,
} from './support/linked_library.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

let witness: ChromiumWitness

beforeAll(async () => {
    witness = await ChromiumWitness.launch()
})
afterAll(async () => {
    await witness?.close()
})

/** A TX app linking `@acme/ui` with `library` installed. */
function appWith(edge: Edge, library: PackedLibrary): string {
    const app = edgeProject(edge, {
        'package.json': JSON.stringify({ name: 'app', type: 'module' }),
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'] } }, ${LINKING} }\n`,
        'src/app.css': '@import "tailwindcss";\n',
        'src/main.ts': `import './app.css'\n${APP_IMPORT}`,
    })
    installLibrary(app, library)
    return app
}

for (const edge of EDGES)
    describe(`a linked library in a Vite app, Tailwind ${edge}`, () => {
        // Packaged once per edge, in the first test that needs it; the files stay in memory.
        let packed: Promise<PackedLibrary> | undefined
        const library = () => (packed ??= packLibrary(edge))

        test('vite build: the selected shards once, the companion for the precompiled CSS, and the rendering', async () => {
            const app = appWith(edge, await library())
            const css = await viteBuild(app)
            for (const name of SELECTED)
                assert.equal(rulesOf(css, name), 1, `.${name} once`)
            assert.equal(rulesOf(css, UNSELECTED), 0, 'an unselected shard')
            assert.doesNotMatch(
                css,
                /tx-precompiled/u,
                'no precompiled CSS ships'
            )
            assert.equal(
                rulesOf(css, 'acme-shell'),
                1,
                "the library's authored companion replaces its foundation"
            )
            const { classes } = (await import(
                pathToFileURL(path.join(app, 'dist/main.js')).href
            )) as { classes: Record<(typeof ELEMENTS)[number]['id'], string> }
            const control = await tailwindBuild(edge, LIBRARY_CSS, [
                ...new Set(
                    ELEMENTS.flatMap((element) => element.control.split(' '))
                ),
            ])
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
            assert.equal(rendered.shell!['border-top-width'], '3px')
            assert.equal(
                rendered.shell!.color,
                'rgb(18, 52, 86)',
                "the companion's fallback carries the library's theme variable"
            )
            assert.notEqual(
                rendered.on!['background-color'],
                rendered.off!['background-color']
            )
        }, 300_000)

        test('vite build: a precompiled marker of another release than the linked one is TX1602', async () => {
            const app = appWith(
                edge,
                withMarkerVersion(await library(), '0.9.0')
            )
            await assert.rejects(viteBuild(app), (error: Error) => {
                assert.match(error.message, /TX1602/u)
                assert.match(error.message, /@acme\/ui@0\.9\.0/u)
                return true
            })
        }, 300_000)

        test('dev: a new release of the installed library rebuilds the CSS with its new class', async () => {
            const app = appWith(edge, await library())
            const server = await createServer({
                ...viteConfig(app),
                server: { middlewareMode: true, ws: false },
            })
            try {
                const cssOf = async () =>
                    (await server.transformRequest('/src/app.css'))!.code
                const before = await cssOf()
                assert.ok(before.includes('.bg-sky-100'))
                assert.ok(!before.includes('.bg-emerald-300'))
                const release = await packLibrary(edge, {
                    change: (files) => {
                        files['src/card.ts'] = files['src/card.ts']!.replace(
                            'bg-sky-100',
                            'bg-emerald-300'
                        )
                    },
                })
                const previous = new Set(
                    fs
                        .readdirSync(installedDirectory(app), {
                            recursive: true,
                            encoding: 'utf8',
                        })
                        .map((file) => path.join(installedDirectory(app), file))
                        .filter((file) => fs.statSync(file).isFile())
                )
                // Only the linked files' events: the release's index and shards (`.txm`) are what the session reads.
                for (const file of new Set([
                    ...previous,
                    ...installLibrary(app, release),
                ]))
                    if (file.includes(`${path.sep}linked${path.sep}`))
                        server.watcher.emit(
                            fs.existsSync(file) ? 'change' : 'unlink',
                            file
                        )
                const deadline = Date.now() + 60_000
                let css = before
                while (Date.now() < deadline) {
                    css = await cssOf()
                    if (css.includes('.bg-emerald-300')) break
                    await new Promise((resolve) => setTimeout(resolve, 200))
                }
                assert.ok(
                    css.includes('.bg-emerald-300'),
                    'the new release reached the CSS'
                )
                assert.ok(
                    !css.includes('.bg-sky-100'),
                    "the old release's class left it"
                )
            } finally {
                await server.close()
            }
        }, 300_000)
    })
