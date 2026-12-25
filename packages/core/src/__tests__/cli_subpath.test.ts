/**
 * `@tailwind-x/core/cli` (public-api §2) runs the `tx` program in process with `runCli`, its IO streams and exit types,
 * without leaking internal session/store/terminal types; the package also ships `diagnostics.schema.json` at its root.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'
import { expect, test } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const manifest = JSON.parse(
    readFileSync(path.join(here, '../../package.json'), 'utf8')
) as {
    files: string[]
    exports: Record<string, Record<string, string>>
}

test(
    '@tailwind-x/core/cli exports only runCli, processIo and their IO/exit types',
    { timeout: 60_000 },
    async () => {
        const cli = await import('../cli.ts')
        expect(Object.keys(cli).toSorted()).toEqual(['processIo', 'runCli'])
        expect(typeof cli.runCli).toBe('function')
        expect(typeof cli.processIo.stdout).toBe('function')
        expect(typeof cli.processIo.stderr).toBe('function')
        const file = path.join(here, '../cli.ts')
        const program = ts.createProgram([file], {
            noEmit: true,
            module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            allowImportingTsExtensions: true,
            customConditions: ['@tailwind-x/source'],
            types: ['node'],
        })
        const checker = program.getTypeChecker()
        const module = checker.getSymbolAtLocation(
            program.getSourceFile(file)!
        )!
        const exported = checker
            .getExportsOfModule(module)
            .map((symbol) => symbol.name)
            .toSorted()
        expect(exported).toEqual([
            'CliExit',
            'CliIo',
            'TxCliOptions',
            'processIo',
            'runCli',
        ])
        for (const internal of [
            'CliProgram',
            'CheckCommand',
            'ExplainCommand',
            'Session',
            'Store',
            'ProjectConfig',
            'Terminal',
        ])
            expect(exported).not.toContain(internal)
        expect(manifest.exports['./cli']).toEqual({
            '@tailwind-x/source': './src/cli.ts',
            types: './dist/cli.d.ts',
            default: './dist/cli.js',
        })
    }
)

test('diagnostics.schema.json ships at the package root', () => {
    expect(manifest.files).toContain('diagnostics.schema.json')
    const file = path.join(here, '../../diagnostics.schema.json')
    expect(existsSync(file)).toBe(true)
    const schema = JSON.parse(readFileSync(file, 'utf8'))
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
    expect(schema.properties.format).toEqual({ const: 1 })
})
