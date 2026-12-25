/**
 * Live tier: what an author is told on the Tailwind edges when a class compiles but no generated type lists it (TX1214:
 * the build succeeds, `tx.css.raw()` silences it, the generated types are the same bytes), and the fixes of a class with
 * a typo (TX1202), an unknown variant (TX1101) and a string of several classes (TX1201).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import type { TxDiagnostic } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

/** `filter` again, with a value Tailwind compiles but cannot enumerate. */
const PLUGIN = `const values = { tint: 'sepia(1)' }
Object.defineProperty(values, 'haze', { value: 'blur(3px)', enumerable: false })
module.exports = {
    handler({ matchUtilities }) {
        matchUtilities({ filter: (value) => ({ filter: value }) }, { values })
    },
}
`

const project = (edge: Edge, source: string, prefix = '') =>
    edgeProject(edge, {
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
        'src/app.css': `@import "tailwindcss"${prefix};\n@plugin "./haze.cjs";\n`,
        'src/haze.cjs': PLUGIN,
        'src/a.ts': source,
    })

/** One build of a project, its types prepared first: its diagnostics, the CSS and the generated files. */
async function run(root: string): Promise<{
    diagnostics: readonly TxDiagnostic[]
    css: string
    types: Readonly<Record<string, string>>
}> {
    const session = await Session.start({ root })
    try {
        await session.prepare()
        const revision = await session.build()
        return {
            diagnostics: revision.diagnostics,
            css: revision.entries.get('app')?.css ?? '',
            types: generated(root),
        }
    } finally {
        await session.dispose()
    }
}

function generated(root: string): Record<string, string> {
    const files: Record<string, string> = {}
    const directory = path.join(root, '.tx')
    for (const name of fs.readdirSync(directory, { recursive: true })) {
        const file = path.join(directory, String(name))
        if (file.endsWith('.d.ts'))
            files[path.relative(directory, file)] = fs.readFileSync(
                file,
                'utf8'
            )
    }
    return files
}

const told = (diagnostics: readonly TxDiagnostic[]) =>
    diagnostics.map(
        ({ code, location, suggestedResolution }) =>
            `${code} ${location?.line}:${location?.column} ${suggestedResolution ?? '-'}`
    )

const style = (spec: string) =>
    `import { tx } from '@tailwind-x/core'\n\nconst s = tx.style(${spec})\nexport const c = tx.className(s)\n`

for (const edge of EDGES)
    describe(`recovery on Tailwind ${edge}`, () => {
        test('a class no type lists builds with a warning; raw silences it; the types are the same', async () => {
            const plain = await run(
                project(edge, style(`{ filter: 'filter-haze' }`))
            )
            assert.deepEqual(told(plain.diagnostics), [
                'TX1214 3:31 Write tx.css.raw("filter-haze").',
            ])
            assert.match(plain.css, /\.filter-haze\s*\{\s*filter: blur\(3px\)/u)
            const raw = await run(
                project(edge, style(`{ filter: tx.css.raw('filter-haze') }`))
            )
            assert.deepEqual(told(raw.diagnostics), [])
            assert.match(raw.css, /\.filter-haze\s*\{\s*filter: blur\(3px\)/u)
            assert.deepEqual(plain.types, raw.types)
            assert.ok(
                Object.values(raw.types).some((text) =>
                    text.includes('filter-tint')
                )
            )
            for (const text of Object.values(raw.types))
                assert.ok(!text.includes('filter-haze'))
        }, 240_000)

        test('the theme prefix belongs to the base', async () => {
            const { diagnostics } = await run(
                project(
                    edge,
                    style(
                        `{ $hover: { filter: 'tw:filter-haze' }, $md: { padding: 'tw:focus:p-4.!' } }`
                    ),
                    ' prefix(tw)'
                )
            )
            assert.deepEqual(told(diagnostics), [
                'TX1214 3:41 Write tx.css.raw("tw:filter-haze").',
                'TX1202 3:77 tw:focus:p-4!',
            ])
        }, 240_000)

        test('a typo, an unknown variant and a string of several classes each name the fix', async () => {
            const { diagnostics } = await run(
                project(
                    edge,
                    style(
                        `{ padding: 'p-4.!', $hovr: { margin: 'm-2' }, margin: 'm-2 p-4' }`
                    )
                )
            )
            assert.deepEqual(
                told(diagnostics)
                    .map((line) => line.replace(/ \d+:\d+/u, ''))
                    .toSorted(),
                [
                    'TX1101 Did you mean $hover?',
                    'TX1201 p-4 sets padding: write it under padding.',
                    'TX1202 p-4!',
                ]
            )
        }, 240_000)
    })
