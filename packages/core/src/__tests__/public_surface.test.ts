/**
 * The `@tailwind-x/core` root surface (docs/reference/public-api.md §3) and `@tailwind-x/core/internal` (§11.5): the
 * declarations export exactly the documented symbols and share none; the root exports exactly one runtime value, `tx`,
 * whose calls are markers or fail closed, and `/internal` exports none.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'
import { expect, test } from 'vitest'
import * as root from '../index.ts'
import * as internal from '../internal.ts'
import { tx as entryTx } from '../entries.ts'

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

// A whole TypeScript program over the declarations: seconds under a loaded machine, so it gets its own budget.
test(
    'the declarations export exactly the documented symbols',
    { timeout: 60_000 },
    () => {
        const files = ['index', 'internal'].map((name) =>
            path.join(here, `../${name}.ts`)
        )
        const program = ts.createProgram(files, {
            noEmit: true,
            module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            allowImportingTsExtensions: true,
            customConditions: ['@tailwind-x/source'],
            types: [],
        })
        const checker = program.getTypeChecker()
        const [exported, behind] = files.map((file) =>
            checker
                .getExportsOfModule(
                    checker.getSymbolAtLocation(program.getSourceFile(file)!)!
                )
                .map((symbol) => symbol.name)
                .toSorted()
        ) as [string[], string[]]
        expect(exported).toEqual(
            documented('tailwind-x-module-exports').toSorted()
        )
        expect(behind).toEqual(
            documented('tailwind-x-internal-exports').toSorted()
        )
        expect(behind.filter((name) => exported.includes(name))).toEqual([])
    }
)

test('the root exports one runtime value, tx; /internal exports none', () => {
    expect(Object.keys(root)).toEqual(documented('tailwind-x-runtime-exports'))
    expect(Object.keys(internal)).toEqual([])
})

test('untransformed code: declarations are inert markers, outputs fail closed with TX1003', () => {
    const style = root.tx.style({} as never)
    expect(style).toEqual({ __txCompilerMarker: 'style', payload: {} })
    expect(Object.isFrozen(style)).toBe(true)
    expect(() => root.tx.props(style)).toThrow(
        /^TX1003: tx\.props is a compiler-owned module-scope marker/u
    )
    expect(() => root.tx.className(style)).toThrow(/^TX1003: tx\.className/u)
    expect(() => root.tx.compose(style)).toThrow(/^TX1003: tx\.compose/u)
    // @ts-expect-error several segments are TX1102 in the types too
    expect(() => root.tx.condition('a:b')).toThrow(/^TX1102: /u)
    // @ts-expect-error whitespace is TX1107 in the types too
    expect(() => root.tx.condition('[& .child]')).toThrow(/^TX1107: /u)
})

test('@tailwind-x/core/eslint exports the plugin, its rules and flat recommended config', async () => {
    const lint = await import('../eslint.ts')
    expect(Object.keys(lint).toSorted()).toEqual([
        'configs',
        'default',
        'rules',
    ])
    expect(Object.keys(lint.rules).toSorted()).toEqual([
        'module-scope-markers',
        'no-dynamic-access',
        'no-method-extraction',
    ])
    expect(Object.keys(lint.configs)).toEqual(['recommended'])
    expect(lint.configs.recommended.plugins?.['tailwind-x']).toBe(lint.default)
})

test('@tailwind-x/core/entries/<id> fails closed with TX1804 on any use', () => {
    expect(() => entryTx.style).toThrow(
        /^TX1804: @tailwind-x\/core\/entries\/<id> ran without the TX build integration/u
    )
})

test('tx.defineTokens records prototype-named namespaces and token keys as own properties', () => {
    const protoKeys = ['__proto__', 'constructor', 'toString'] as const
    const shape = Object.fromEntries([
        [
            'color',
            Object.fromEntries(protoKeys.map((key) => [key, root.tx.token()])),
        ],
        ...protoKeys.map((key) => [key, { leaf: root.tx.token() }]),
    ]) as Record<string, Record<string, unknown>>
    const tokens = root.tx.defineTokens(shape as never) as Record<
        string,
        Record<string, unknown>
    >

    expect(Object.hasOwn(tokens, 'color')).toBe(true)
    for (const key of protoKeys) {
        expect(Object.hasOwn(tokens, key)).toBe(true)
        expect(tokens[key]?.leaf).toEqual({
            __txCompilerMarker: 'token-ref',
            payload: { namespace: key, path: ['leaf'] },
        })
        expect(Object.hasOwn(tokens.color!, key)).toBe(true)
        expect(tokens.color![key]).toEqual({
            __txCompilerMarker: 'token-ref',
            payload: { namespace: 'color', path: [key] },
        })
    }
})
