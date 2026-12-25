/**
 * `@tailwind-x/core/vite` (public-api §2, §11): the declarations export exactly the documented symbols, and the module's
 * runtime values are the live plugins (`default`) and `tailwindXFrame`.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'
import { expect, test } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))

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

test(
    'the declarations export exactly the documented symbols',
    { timeout: 60_000 },
    () => {
        const file = path.join(here, '../vite.ts')
        const program = ts.createProgram([file], {
            noEmit: true,
            module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            allowImportingTsExtensions: true,
            customConditions: ['@tailwind-x/source'],
            types: [],
        })
        const checker = program.getTypeChecker()
        const module = checker.getSymbolAtLocation(
            program.getSourceFile(file)!
        )!
        expect(
            checker
                .getExportsOfModule(module)
                .map((symbol) => symbol.name)
                .toSorted()
        ).toEqual(documented('tailwind-x-vite-exports').toSorted())
    }
)

test('the runtime values are the live plugins and tailwindXFrame', async () => {
    const vite = await import('../vite.ts')
    expect(Object.keys(vite).toSorted()).toEqual(['default', 'tailwindXFrame'])
    const plugins = vite.default()
    expect(plugins.map((plugin) => plugin.name)).toEqual([
        'tailwind-x:compiler',
        'tailwind-x:css',
    ])
    expect(typeof vite.tailwindXFrame).toBe('function')
    const manifest = JSON.parse(
        readFileSync(path.join(here, '../../package.json'), 'utf8')
    ) as { exports: Record<string, unknown> }
    expect(manifest.exports['./vite']).toEqual({
        '@tailwind-x/source': './src/vite.ts',
        types: './dist/vite.d.ts',
        default: './dist/vite.js',
    })
})
