/**
 * `@tailwind-x/core/session` (public-api §2, §11): the declarations export exactly the documented symbols, which are
 * every contract type of `session/src/api/contracts.ts` and the five public functions, and no engine internal; the
 * runtime values are those functions; the manifest routes the subpath.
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

/** The exported names of each module, read by one TypeScript program. */
function exportsOf(files: readonly string[]): string[][] {
    const program = ts.createProgram([...files], {
        noEmit: true,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        allowImportingTsExtensions: true,
        customConditions: ['@tailwind-x/source'],
        types: [],
    })
    const checker = program.getTypeChecker()
    return files.map((file) =>
        checker
            .getExportsOfModule(
                checker.getSymbolAtLocation(program.getSourceFile(file)!)!
            )
            .map((symbol) => symbol.name)
            .toSorted()
    )
}

const FUNCTIONS = [
    'buildProjectOnce',
    'createDevelopmentBuildSession',
    'cssRoutes',
    'fileEvidence',
    'formatDiagnostics',
]

test(
    'the declarations export the documented symbols: every contract type and the five functions',
    { timeout: 60_000 },
    () => {
        const [facade, contracts] = exportsOf([
            path.join(here, '../session.ts'),
            path.join(here, '../../../session/src/api/contracts.ts'),
        ])
        expect(facade).toEqual(
            documented('tailwind-x-session-exports').toSorted()
        )
        expect(facade).toEqual([...contracts!, ...FUNCTIONS].toSorted())
        for (const internal of ['Session', 'EntryPipeline', 'TypesStage'])
            expect(facade).not.toContain(internal)
    }
)

test('the runtime values are the five functions, and the manifest routes the subpath', async () => {
    const session = await import('../session.ts')
    expect(Object.keys(session).toSorted()).toEqual(FUNCTIONS)
    for (const name of FUNCTIONS)
        expect(typeof (session as Record<string, unknown>)[name]).toBe(
            'function'
        )
    const manifest = JSON.parse(
        readFileSync(path.join(here, '../../package.json'), 'utf8')
    ) as { exports: Record<string, unknown> }
    expect(manifest.exports['./session']).toEqual({
        '@tailwind-x/source': './src/session.ts',
        types: './dist/session.d.ts',
        default: './dist/session.js',
    })
})
