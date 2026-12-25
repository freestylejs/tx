/**
 * The entry's `theme` locator (configuration reference, entry fields): `module#export`, the module relative to the
 * project root, names the root Theme Family, so the entry's other complete families are not root (no TX1260) and an
 * override varies the named one. A locator that names no Theme Family of the entry is TX0001 at the config's `theme`
 * key, and the election runs as without it. Without a locator nothing changes.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { type CompileOptions, compileSources } from './support/sources.ts'

const APP = `import { tx } from '@tailwind-x/core'
export const tokens = tx.defineTokens({ color: { surface: tx.token() } })
export const app = tx.createTheme(tokens, { color: { surface: '#ffffff' } }, { defaultMode: 'light' })
`

const BRAND = `import { tx } from '@tailwind-x/core'
const tokens = tx.defineTokens({ color: { accent: tx.token() } })
export const brand = tx.createTheme(tokens, { color: { accent: '#00ff00' } }, { defaultMode: 'dark' })
export const tinted = tx.createThemeOverride(brand, { color: { accent: '#0000ff' } })
`

const SOURCES = {
    '/project/src/app-theme.ts': APP,
    '/project/src/brand-theme.ts': BRAND.replace(
        /^export const tinted.*\n/mu,
        ''
    ),
}

const AT = { file: '/project/tx.config.ts', line: 3, column: 5 }

const run = (
    sources: Readonly<Record<string, string>>,
    options: CompileOptions = {}
) => {
    const result = compileSources(sources, {}, options)
    return {
        ...result,
        theme: result.theme,
        located: result.themeDiagnostics.map(
            (diagnostic) =>
                `${diagnostic.code} ${diagnostic.location?.file}:${diagnostic.location?.line}:${diagnostic.location?.column}`
        ),
    }
}

const locator = (text: string) => ({ locator: { text, location: AT } })

describe('the theme locator elects the root Theme Family', () => {
    test('without a locator, two complete root families are TX1260', () => {
        const { located } = run(SOURCES)
        assert.deepEqual(located, ['TX1260 /project/src/brand-theme.ts:3:22'])
    })

    test('the named family is the root: its default mode, and the other family supplies its contract', () => {
        const { located, theme, allCodes } = run(
            SOURCES,
            locator('./src/app-theme.ts#app')
        )
        assert.deepEqual(located, [])
        assert.deepEqual(allCodes, [])
        assert.match(theme.values, /^:root, \[data-tx-mode="light"\] \{/u)
        assert.match(theme.values, /#00ff00/u)
        assert.match(theme.values, /#ffffff/u)
        const other = run(SOURCES, locator('./src/brand-theme.ts#brand'))
        assert.deepEqual(other.located, [])
        assert.match(other.theme.values, /^:root, \[data-tx-mode="dark"\] \{/u)
    })

    test('an override varies the named root; one of another family is TX1705', () => {
        const sources = {
            ...SOURCES,
            '/project/src/brand-theme.ts': BRAND,
        }
        assert.deepEqual(
            run(sources, locator('./src/brand-theme.ts#brand')).allCodes,
            []
        )
        assert.deepEqual(
            run(sources, locator('./src/app-theme.ts#app')).allCodes,
            ['TX1705']
        )
    })

    test('a locator that names no Theme Family of the entry is TX0001 at the config key; the election runs without it', () => {
        for (const [text, message] of [
            ['./src/app-theme.ts', /is not module#export/u],
            ['#app', /is not module#export/u],
            ['./src/app-theme.ts#', /is not module#export/u],
            [
                './src/missing.ts#app',
                /src\/missing\.ts is not a source of entry app/u,
            ],
            ['./src/app-theme.ts#nope', /does not export "nope"/u],
            [
                './src/app-theme.ts#tokens',
                /"tokens" of src\/app-theme\.ts is not a Theme Family/u,
            ],
        ] as const) {
            const { located, themeDiagnostics } = run(SOURCES, locator(text))
            assert.deepEqual(
                located,
                [
                    'TX1260 /project/src/brand-theme.ts:3:22',
                    'TX0001 /project/tx.config.ts:3:5',
                ],
                text
            )
            assert.match(themeDiagnostics.at(-1)!.message, message, text)
            assert.equal(themeDiagnostics.at(-1)!.entryId, 'app')
        }
    })
})
