/**
 * Live tier, webpack, Next and PostCSS: a TX app links `@acme/ui`, packaged by `tx package` (linked and
 * precompiled) and installed under its `node_modules`, on both edges. Webpack and `next build --webpack` ship exactly the
 * selected shards' classes, replace the library's marked precompiled CSS with its authored companion (module CSS with
 * nothing) through the CSS pre-loader, and refuse a marker of another release with TX1602. PostCSS builds the entry
 * with the selected shards; it loads no other stylesheet, so a precompiled file the bundler imports is kept (the PostCSS
 * host replaces only the root it is given).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { type Edge, edgeProject, linkPackage } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import {
    linkNext,
    NEXT_ENTRY,
    nextBuild,
    postcssBuild,
    textUnder,
    webpackBuild,
} from './support/host_builds.ts'
import {
    APP_IMPORT,
    installLibrary,
    LINKING,
    type PackedLibrary,
    packLibrary,
    rulesOf,
    SELECTED,
    UNSELECTED,
    withMarkerVersion,
} from './support/linked_library.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

/** A TX app linking `@acme/ui` with `library` installed: `src/main.ts` imports its CSS entry and the library. */
function appWith(edge: Edge, library: PackedLibrary): string {
    const app = edgeProject(edge, {
        'package.json': JSON.stringify({ name: 'app', type: 'module' }),
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './assets/app.css' } }, ${LINKING} }\n`,
        'src/app.css': '@import "tailwindcss";\n',
        'src/main.ts': `import './app.css'\n${APP_IMPORT}`,
    })
    installLibrary(app, library)
    return app
}

/** A Next app linking `@acme/ui`: the page renders the library's classes. */
function nextAppWith(edge: Edge, library: PackedLibrary): string {
    const app = edgeProject(edge, {
        'tx.config.mjs': `export default { entries: { app: { css: './app/globals.css', include: ['./app/**/*.{js,jsx}'], output: './tx/app.css' } }, ${LINKING} }\n`,
        'next.config.mjs': `import { withTailwindX } from ${NEXT_ENTRY}\nimport txConfig from './tx.config.mjs'\n\nexport default withTailwindX({}, { config: txConfig })\n`,
        'app/globals.css': '@import "tailwindcss";\n',
        'app/layout.jsx': `import './globals.css'\n\nexport default function RootLayout({ children }) {\n    return (\n        <html lang="en">\n            <body>{children}</body>\n        </html>\n    )\n}\n`,
        'app/page.jsx': `import { badge, card } from '@acme/ui'\n\nexport default function Page() {\n    return (\n        <main className={card(true)}>\n            <span className={badge}>ui</span>\n            <div className="acme-shell">shell</div>\n        </main>\n    )\n}\n`,
    })
    linkNext(app, linkPackage)
    installLibrary(app, library)
    return app
}

/** The shipped CSS holds each selected class once, no unselected shard, no precompiled CSS, and the companion. */
function assertLinkedCss(css: string, where: string): void {
    for (const name of SELECTED)
        assert.equal(rulesOf(css, name), 1, `${where}: .${name} once`)
    assert.equal(rulesOf(css, UNSELECTED), 0, `${where}: an unselected shard`)
    assert.doesNotMatch(css, /tx-precompiled/u, `${where}: precompiled CSS`)
    assert.equal(
        rulesOf(css, 'acme-shell'),
        1,
        `${where}: the authored companion replaces the foundation`
    )
}

for (const edge of EDGES)
    describe(`a linked library in webpack, Next and PostCSS apps, Tailwind ${edge}`, () => {
        let packed: Promise<PackedLibrary> | undefined
        const library = () => (packed ??= packLibrary(edge))

        test('webpack: the selected shards once and the companion for the precompiled CSS', async () => {
            const built = await webpackBuild(appWith(edge, await library()))
            assert.deepEqual(built.errors, [])
            // style-loader carries every stylesheet in the bundle: the entry's and the library's.
            assertLinkedCss(built.bundle(), 'bundle')
            const asset = built.asset()
            for (const name of SELECTED)
                assert.equal(rulesOf(asset, name), 1, `asset: .${name}`)
            assert.equal(rulesOf(asset, UNSELECTED), 0)
        }, 300_000)

        test('webpack: a precompiled marker of another release than the linked one is TX1602', async () => {
            const app = appWith(
                edge,
                withMarkerVersion(await library(), '0.9.0')
            )
            const errors = (await webpackBuild(app)).errors.join('\n')
            assert.match(errors, /TX1602/u)
            assert.match(errors, /@acme\/ui@0\.9\.0/u)
        }, 300_000)

        test('next build --webpack: the selected shards once, the companion, the prerendered classes', async () => {
            const app = nextAppWith(edge, await library())
            const { status, output } = nextBuild(app)
            assert.equal(status, 0, output)
            assertLinkedCss(
                textUnder(path.join(app, '.next/static'), '.css'),
                "Next's CSS"
            )
            assert.match(
                textUnder(path.join(app, '.next/server/app'), 'index.html'),
                /<main class="p-6 text-slate-700 bg-sky-100"><span class="mt-4 rounded-lg bg-amber-200">ui<\/span>/u
            )
        }, 360_000)

        test('PostCSS: the entry holds the selected shards; the host loads no other stylesheet', async () => {
            const css = await postcssBuild(appWith(edge, await library()))
            for (const name of SELECTED)
                assert.equal(rulesOf(css, name), 1, `.${name}`)
            assert.equal(rulesOf(css, UNSELECTED), 0)
            assert.doesNotMatch(css, /tx-precompiled|acme-shell/u)
        }, 300_000)
    })

describe('Next with mixed releases', () => {
    test('next build --webpack: a precompiled marker of another release than the linked one is TX1602', async () => {
        const app = nextAppWith(
            '4.3.5',
            withMarkerVersion(await packLibrary('4.3.5'), '0.9.0')
        )
        const { status, output } = nextBuild(app)
        assert.notEqual(status, 0)
        assert.match(output, /TX1602/u)
        assert.match(output, /@acme\/ui@0\.9\.0/u)
    }, 360_000)
})
