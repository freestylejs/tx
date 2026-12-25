import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { test } from 'vitest'

// The gzip budget of the shipped runtime: esbuild
// `--bundle --minify --format=esm`, gzip level 9, for three entries: `props`
// alone, `props` with recipes, and every export. The runtime trusts its types
// and carries no entry, provenance or operand checks; the one merge certifies
// narrowing and compares writing modes, links and origins.
const SOURCE_DIR = path.resolve(import.meta.dirname, '..')

const BUDGETS = {
    'props-only': 1325,
    'props+recipe': 1575,
    // Measured 1379 B gz on 2026-11-14 (props-only measured 1213); the same headroom as props-only.
    'props+theme': 1475,
    'all-exports': 1800,
} as const

interface Esbuild {
    build(options: Record<string, unknown>): Promise<{
        readonly outputFiles?: readonly { readonly contents: Uint8Array }[]
    }>
}

const esbuild = createRequire(import.meta.url)('esbuild') as Esbuild

async function measure(source: string): Promise<{
    readonly minBytes: number
    readonly gzipBytes: number
    readonly minified: string
}> {
    const result = await esbuild.build({
        stdin: {
            contents: source,
            loader: 'ts',
            resolveDir: SOURCE_DIR,
            sourcefile: 'size-budget-entry.ts',
        },
        bundle: true,
        minify: true,
        format: 'esm',
        platform: 'neutral',
        target: 'es2022',
        legalComments: 'none',
        logLevel: 'silent',
        write: false,
    })
    const output = result.outputFiles?.[0]?.contents
    assert.ok(output, 'esbuild produced no output')
    const minified = Buffer.from(output).toString('utf8')
    return {
        minBytes: output.byteLength,
        gzipBytes: gzipSync(output, { level: 9 }).byteLength,
        minified,
    }
}

function entrySource(exportLine: string): string {
    return `${exportLine}\n`
}

const MERGE_SOURCE = path.join(SOURCE_DIR, 'merge.ts')
const RECIPE_SOURCE = path.join(SOURCE_DIR, 'recipe.ts')
const THEME_SOURCE = path.join(SOURCE_DIR, 'theme.ts')

const ENTRIES = {
    'props-only': entrySource(
        `export { props } from ${JSON.stringify(MERGE_SOURCE)};`
    ),
    'props+recipe': entrySource(
        `export { props } from ${JSON.stringify(MERGE_SOURCE)};\n` +
            `export { createRecipe } from ${JSON.stringify(RECIPE_SOURCE)};`
    ),
    'props+theme': entrySource(
        `export { props } from ${JSON.stringify(MERGE_SOURCE)};\n` +
            `export { themeFamily, themeOverride } from ${JSON.stringify(THEME_SOURCE)};`
    ),
    'all-exports': entrySource(
        `export * from ${JSON.stringify(MERGE_SOURCE)};\n` +
            `export * from ${JSON.stringify(RECIPE_SOURCE)};\n` +
            `export * from ${JSON.stringify(THEME_SOURCE)};`
    ),
} as const

test('the runtime bundles stay within the gzip budget without a TextEncoder', async () => {
    const measured: Record<string, { minBytes: number; gzipBytes: number }> = {}
    for (const [name, source] of Object.entries(ENTRIES)) {
        const result = await measure(source)
        measured[name] = result
        process.stdout.write(
            `${name}: ${result.minBytes} min, ${result.gzipBytes} gz
`
        )
        // The comparator reads code points; no encoder is shipped.
        assert.doesNotMatch(result.minified, /TextEncoder/u, name)
        assert.ok(
            result.gzipBytes <= BUDGETS[name as keyof typeof BUDGETS],
            `${name}: ${result.gzipBytes} gz over budget ${BUDGETS[name as keyof typeof BUDGETS]} (${JSON.stringify(measured)})`
        )
    }
})
