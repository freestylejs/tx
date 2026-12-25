/**
 * Live tier: every host selects the same shards. The confluence library (testkit), packaged by `tx package`
 * and installed under each app's `node_modules`, is linked by one app importing `confluenceProps`; Vite, webpack, Next
 * and PostCSS each build it, on both edges, and the classes of each build's `@layer utilities` are one set: every
 * confluence case, and nothing of the module no import reaches (`src/badge.ts`).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import {
    CONFLUENCE_CASES,
    CONFLUENCE_VARIANT,
    type Edge,
    edgeProject,
    LIBRARY_NAME,
    libraryFiles,
    linkPackage,
} from '@tailwind-x/testkit'
import { parse } from 'postcss'
import { describe, test } from 'vitest'
import {
    linkNext,
    NEXT_ENTRY,
    nextBuild,
    postcssBuild,
    textUnder,
    viteBuild,
    webpackBuild,
} from './support/host_builds.ts'
import {
    installLibrary,
    linking,
    type PackedLibrary,
    packLibrary,
} from './support/linked_library.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const ENTRY_CSS = `@import "tailwindcss";\n${CONFLUENCE_VARIANT}\n`
const IMPORT = `import { confluenceProps } from '${LIBRARY_NAME}'`

/** One CSS escape undone (`\:` and hex escapes such as `\21 `). */
const unescape = (name: string): string =>
    name.replace(/\\(?:([0-9a-fA-F]{1,6}) ?|(.))/gu, (_, hex, char) =>
        hex === undefined
            ? char
            : String.fromCodePoint(Number.parseInt(hex, 16))
    )

/** The class each rule under `@layer utilities` styles (its selector's first class), as a sorted set. */
function utilityClasses(css: string): string[] {
    const classes = new Set<string>()
    parse(css).walkAtRules('layer', (layer) => {
        if (layer.params !== 'utilities') return
        layer.walkRules((rule) => {
            const match = /^\.((?:\\[0-9a-fA-F]{1,6} ?|\\.|[\w-])+)/u.exec(
                rule.selector
            )
            if (match) classes.add(unescape(match[1]!))
        })
    })
    return [...classes].sort()
}

/** An app for Vite, webpack and PostCSS: `src/main.ts` imports its entry and renders the confluence cases. */
function appWith(edge: Edge, library: PackedLibrary): string {
    const app = edgeProject(edge, {
        'package.json': JSON.stringify({ name: 'app', type: 'module' }),
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './assets/app.css' } }, ${linking(LIBRARY_NAME)} }\n`,
        'src/app.css': ENTRY_CSS,
        'src/main.ts': `import './app.css'\n${IMPORT}\nexport const view = confluenceProps(true)\n`,
    })
    installLibrary(app, library)
    return app
}

function nextAppWith(edge: Edge, library: PackedLibrary): string {
    const app = edgeProject(edge, {
        'tx.config.mjs': `export default { entries: { app: { css: './app/globals.css', include: ['./app/**/*.{js,jsx}'], output: './tx/app.css' } }, ${linking(LIBRARY_NAME)} }\n`,
        'next.config.mjs': `import { withTailwindX } from ${NEXT_ENTRY}\nimport txConfig from './tx.config.mjs'\n\nexport default withTailwindX({}, { config: txConfig })\n`,
        'app/globals.css': ENTRY_CSS,
        'app/layout.jsx': `import './globals.css'\n\nexport default function RootLayout({ children }) {\n    return (\n        <html lang="en">\n            <body>{children}</body>\n        </html>\n    )\n}\n`,
        'app/page.jsx': `${IMPORT}\n\nexport default function Page() {\n    const view = confluenceProps(true)\n    return <main className={view.important.className}>confluence</main>\n}\n`,
    })
    linkNext(app, linkPackage)
    installLibrary(app, library)
    return app
}

for (const edge of EDGES)
    describe(`every host selects the same shards of the confluence library, Tailwind ${edge}`, () => {
        test('Vite, webpack, Next and PostCSS build one set of utilities', async () => {
            const library = await packLibrary(edge, {
                files: libraryFiles(),
                main: 'src/confluence_view.js',
            })
            const app = appWith(edge, library)
            const webpack = await webpackBuild(app)
            assert.deepEqual(webpack.errors, [])
            const next = nextAppWith(edge, library)
            const nextRun = nextBuild(next)
            assert.equal(nextRun.status, 0, nextRun.output)
            const hosts = {
                vite: utilityClasses(await viteBuild(app)),
                webpack: utilityClasses(webpack.asset()),
                next: utilityClasses(
                    textUnder(path.join(next, '.next/static'), '.css')
                ),
                postcss: utilityClasses(await postcssBuild(app)),
            }
            const cases = Object.values(CONFLUENCE_CASES).flatMap((list) =>
                list.split(' ')
            )
            for (const name of cases)
                assert.ok(hosts.vite.includes(name), `${name} is selected`)
            assert.ok(!hosts.vite.includes('mt-4'), 'badge is not selected')
            for (const [host, classes] of Object.entries(hosts))
                assert.deepEqual(classes, hosts.vite, host)
        }, 480_000)
    })
