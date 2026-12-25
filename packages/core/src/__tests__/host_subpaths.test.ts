/**
 * `@tailwind-x/core/webpack`, `@tailwind-x/core/next` and `@tailwind-x/core/postcss` (public-api §2, §11): each module's declarations
 * export exactly the documented symbols, its runtime values are the host's entry points, and the manifest routes the
 * subpath to its source and `dist` targets.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'
import { expect, test } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const manifest = JSON.parse(
    readFileSync(path.join(here, '../../package.json'), 'utf8')
) as {
    exports: Record<string, unknown>
    dependencies: Record<string, string>
    peerDependenciesMeta: Record<string, { optional: boolean }>
}

function documented(marker: string): string[] {
    const text = readFileSync(
        path.join(here, '../../../../docs/reference/public-api.md'),
        'utf8'
    )
    const block = text
        .split(`<!-- ${marker}:start -->`)[1]!
        .split(`<!-- ${marker}:end -->`)[0]!
    return [...block.matchAll(/`([^`]+)`/gu)].map((match) => match[1]!)
}

const SUBPATHS = ['webpack', 'next', 'postcss'] as const

test(
    'the declarations export exactly the documented symbols',
    { timeout: 60_000 },
    () => {
        const files = SUBPATHS.map((name) => path.join(here, `../${name}.ts`))
        const program = ts.createProgram(files, {
            noEmit: true,
            module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            allowImportingTsExtensions: true,
            customConditions: ['@tailwind-x/source'],
            types: ['node'],
        })
        const checker = program.getTypeChecker()
        for (const [index, name] of SUBPATHS.entries()) {
            const module = checker.getSymbolAtLocation(
                program.getSourceFile(files[index]!)!
            )!
            expect([
                name,
                checker
                    .getExportsOfModule(module)
                    .map((symbol) => symbol.name)
                    .toSorted(),
            ]).toEqual([
                name,
                documented(`tailwind-x-${name}-exports`).toSorted(),
            ])
        }
    }
)

test('the runtime values are the hosts entry points', async () => {
    const webpack = await import('../webpack.ts')
    expect(Object.keys(webpack).toSorted()).toEqual(['default'])
    expect(typeof webpack.default).toBe('function')
    const next = await import('../next.ts')
    expect(Object.keys(next).toSorted()).toEqual(['default'])
    expect(typeof next.default).toBe('function')
    const postcss = await import('../postcss.ts')
    expect(Object.keys(postcss).toSorted()).toEqual(['default'])
    expect(postcss.default.postcss).toBe(true)
    const plugin = postcss.default({
        config: 'tx.config.ts',
        entryId: 'app',
    }) as {
        postcssPlugin: string
    }
    expect(plugin.postcssPlugin).toBe('tailwind-x')
})

test('the manifest routes each subpath; webpack and next are optional peers, postcss a dependency', () => {
    for (const name of SUBPATHS)
        expect(manifest.exports[`./${name}`]).toEqual({
            '@tailwind-x/source': `./src/${name}.ts`,
            types: `./dist/${name}.d.ts`,
            default: `./dist/${name}.js`,
        })
    // tx package parses CSS with PostCSS, so the facade depends on it; the bundler hosts stay the app's.
    expect(manifest.dependencies.postcss).toBe('8.5.32')
    expect([
        manifest.peerDependenciesMeta.webpack,
        manifest.peerDependenciesMeta.next,
    ]).toEqual([{ optional: true }, { optional: true }])
})
