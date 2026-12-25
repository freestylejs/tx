/**
 * Live tier: `next build --webpack` over a Next.js app with `withTailwindX`, on the Tailwind edges (integrations guide,
 * "Next.js"). The pages ship residuals, Next's CSS pipeline ships the entry's committed CSS from the stylesheet the
 * layout imports, and the prerendered HTML carries the folded classes. Under Turbopack (`next build` with no flag, Next
 * 16's default) `withTailwindX` throws TX1811 before a config is returned.
 *
 * Next runs in a process of its own over the workspace sources (`--conditions=@tailwind-x/source`, Node's type
 * stripping); its `next`, `react` and `react-dom` are this package's.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Edge, edgeProject, linkPackage } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const packageDir = (name: string) =>
    path.dirname(require.resolve(`${name}/package.json`))
const NEXT = packageDir('next')
const NEXT_ENTRY = JSON.stringify(path.resolve(here, '../next/index.ts'))

function appOn(edge: Edge): string {
    const root = edgeProject(edge, {
        'tx.config.mjs': `export default { entries: { app: { css: './app/globals.css', include: ['./app/**/*.{js,jsx}'], output: './tx/app.css' } } }\n`,
        'next.config.mjs': `import { withTailwindX } from ${NEXT_ENTRY}\nimport txConfig from './tx.config.mjs'\n\nexport default withTailwindX({}, { config: txConfig })\n`,
        'app/globals.css': '@import "tailwindcss";\n',
        'app/styles.js': `import { tx } from '@tailwind-x/core'\n\nexport const s = tx.create({\n    card: { padding: 'p-6', backgroundColor: 'bg-sky-100' },\n})\n`,
        'app/layout.jsx': `import './globals.css'\n\nexport default function RootLayout({ children }) {\n    return (\n        <html lang="en">\n            <body>{children}</body>\n        </html>\n    )\n}\n`,
        'app/page.jsx': `import { tx } from '@tailwind-x/core'\nimport { s } from './styles.js'\n\nexport default function Page() {\n    return <main className={tx.className(s.card)}>tailwind-x</main>\n}\n`,
    })
    for (const name of ['next', 'react', 'react-dom'])
        linkPackage(root, name, packageDir(name))
    linkPackage(
        root,
        '@tailwind-x/runtime',
        path.resolve(here, '../../../runtime')
    )
    return root
}

function nextBuild(root: string, flags: readonly string[]) {
    // Next picks its bundler from its flags and a set TURBOPACK; the test's own environment decides neither.
    const env: NodeJS.ProcessEnv = {
        ...process.env,
        NODE_OPTIONS: '--conditions=@tailwind-x/source',
        NEXT_TELEMETRY_DISABLED: '1',
        CI: '1',
        NO_COLOR: '1',
        NODE_ENV: 'production',
    }
    delete env.TURBOPACK
    const result = spawnSync(
        process.execPath,
        [path.join(NEXT, 'dist/bin/next'), 'build', ...flags],
        {
            cwd: root,
            encoding: 'utf8',
            timeout: 300_000,
            env,
        }
    )
    return {
        status: result.status,
        output: `${result.stdout}\n${result.stderr}`,
    }
}

/** Every file under `directory` whose path ends with `suffix`. */
function filesUnder(directory: string, suffix: string): string[] {
    return fs
        .readdirSync(directory, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith(suffix))
        .map((file) => path.join(directory, file))
}

for (const edge of EDGES)
    describe(`Next.js host on Tailwind ${edge}`, () => {
        test('next build --webpack ships residuals, the entry CSS and the folded classes', () => {
            const root = appOn(edge)
            const { status, output } = nextBuild(root, ['--webpack'])
            assert.equal(status, 0, output)
            const css = filesUnder(path.join(root, '.next/static'), '.css')
                .map((file) => fs.readFileSync(file, 'utf8'))
                .join('\n')
            for (const name of ['p-6', 'bg-sky-100'])
                assert.ok(css.includes(`.${name}`), `.${name} in Next's CSS`)
            const html = filesUnder(
                path.join(root, '.next/server/app'),
                'index.html'
            )
            assert.ok(html.length > 0, 'the page is prerendered')
            assert.match(
                fs.readFileSync(html[0]!, 'utf8'),
                /<main class="p-6 bg-sky-100">tailwind-x<\/main>/u
            )
            const chunks = filesUnder(path.join(root, '.next/server'), '.js')
                .map((file) => fs.readFileSync(file, 'utf8'))
                .join('\n')
            assert.doesNotMatch(
                chunks,
                /tx\.create\(/u,
                'no authoring call ships'
            )
            assert.ok(
                filesUnder(path.join(root, '.next'), path.join('tx', 'app.css'))
                    .length > 0,
                'the configured CSS asset is emitted'
            )
        }, 360_000)
    })

describe('Next.js under Turbopack', () => {
    test('next build (Turbopack by default) fails with TX1811 naming --webpack', () => {
        const root = appOn('4.3.5')
        const { status, output } = nextBuild(root, [])
        assert.notEqual(status, 0)
        assert.match(output, /TX1811/u)
        assert.match(output, /Turbopack/u)
        assert.match(output, /--webpack/u)
    }, 360_000)
})
