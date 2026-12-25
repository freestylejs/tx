/**
 * Linked package tokens in the generated schema (library reference D), over the Tailwind 4.3.3 recordings:
 * `PackageTokens` lists each linked package's contracts by the names `tx.packageTokens()` accepts, each with its tree,
 * so the returned contract re-themes and reads exactly as a local one; an unknown package or name is a type error.
 */
import type { PortableTokenGroup } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import { type PackageTokenTypes, Typegen } from '../index.ts'
import {
    recordedAnswers,
    referenceTheme,
    summaryOf,
} from './support/fixtures.ts'
import { typeCheck } from './support/type_check.ts'

const leaf = { kind: 'token', override: false } as const
const TREE: PortableTokenGroup = {
    kind: 'group',
    entries: [
        {
            name: 'color',
            value: {
                kind: 'group',
                entries: [
                    { name: 'brand', value: leaf },
                    { name: 'brandSoft', value: leaf },
                ],
            },
        },
    ],
}

const UI: PackageTokenTypes = {
    packageName: '@acme/ui',
    names: [
        { name: 'src/tokens.ts#uiTokens', groups: TREE },
        { name: 'uiTokens', groups: TREE },
    ],
}

function prepared(packageTokens: readonly PackageTokenTypes[]) {
    const typegen = new Typegen()
    const app = typegen.catalogue(
        summaryOf('4.3.3'),
        recordedAnswers('4.3.3'),
        referenceTheme('4.3.3')
    )
    return [
        ...app.files,
        ...typegen.entries({
            defaultEntry: 'app',
            entries: [{ id: 'app', catalogue: app, packageTokens }],
        }),
    ]
}

describe('package tokens in the schema', () => {
    test('each accepted name with its tree; none is {}', () => {
        const schema = (files: ReturnType<typeof prepared>) =>
            files.find((file) => file.path.endsWith('app/schema.d.ts'))!.content
        expect(schema(prepared([]))).toContain('  readonly PackageTokens: {};')
        expect(schema(prepared([UI]))).toContain(
            [
                '  readonly PackageTokens: {',
                '    readonly "@acme/ui": {',
                '      readonly "src/tokens.ts#uiTokens": { readonly "color": { readonly "brand": import("@tailwind-x/core/internal").TxTokenSlot; readonly "brandSoft": import("@tailwind-x/core/internal").TxTokenSlot; }; };',
                '      readonly "uiTokens": { readonly "color": { readonly "brand": import("@tailwind-x/core/internal").TxTokenSlot; readonly "brandSoft": import("@tailwind-x/core/internal").TxTokenSlot; }; };',
                '    };',
                '  };',
            ].join('\n')
        )
    })

    test('tx.packageTokens() re-themes, overrides and reads its tokens as a local contract; unknown names are errors', () => {
        const { diagnostics } = typeCheck(prepared([UI]), {
            'src/app.ts': `import { tx } from '@tailwind-x/core'
const ui = tx.packageTokens('@acme/ui', 'uiTokens')
export const theme = tx.createTheme(ui, { color: { brand: ['#fff', '#000'], brandSoft: '#eee' } })
export const full = tx.createTheme(tx.packageTokens('@acme/ui', 'src/tokens.ts#uiTokens'), { color: { brand: '#fff', brandSoft: '#eee' } }, { root: false })
export const teal = tx.createThemeOverride(ui, { color: { brand: '#0f8f86' } })
export const brand = ui.color.brand
// @ts-expect-error a package the entry does not link
tx.packageTokens('@nope/x', 'uiTokens')
// @ts-expect-error a contract the package does not ship
tx.packageTokens('@acme/ui', 'other')
// @ts-expect-error a token the contract does not have
export const missing = ui.color.nope
`,
        })
        expect(diagnostics).toEqual([])
    }, 120_000)
})
