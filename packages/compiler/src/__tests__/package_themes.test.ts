/**
 * Linked package themes in the consumer (library reference B–D): a library's portable definitions,
 * made by the producer's own export from real sources, are rebound under `<package>:<module>#<export>` and join the one
 * projection beside the app's. Root election (a local root wins, a single producer root is adopted, two are TX1608),
 * re-theming and overriding through `tx.packageTokens()`, its lookup (TX1602 listing the choices), collisions (TX1607),
 * package tokens under the app's keys, a sidecar whose family names a contract it does not ship (TX1706), and the
 * post-load namespace checks the consumer's Tailwind decides (TX1251, TX1265), unlocated and naming the contract.
 */
import assert from 'node:assert/strict'
import { analyzeModule, type ModuleAnalysis } from '@tailwind-x/frontend'
import { declarationCells } from '@tailwind-x/model'
import { className } from '@tailwind-x/runtime/merge'
import { describe, test } from 'vitest'
import { type LinkedThemes, PortableThemeExport } from '../index.ts'
import { execute } from './support/execute.ts'
import { SURFACE } from './support/program.ts'
import { compileSources } from './support/sources.ts'

const FACADE = `import { tx } from '@tailwind-x/core'\n`

/** What `tx package` ships for a library whose files are `sources` (paths below its root). */
function shipped(
    name: string,
    sources: Readonly<Record<string, string>>
): LinkedThemes {
    const root = `/work/${name.replace(/\W/gu, '')}`
    const modules = new Map<string, ModuleAnalysis>(
        Object.entries(sources).map(([file, text]) => [
            `${root}/${file}`,
            analyzeModule(text, { fileName: `${root}/${file}` }),
        ])
    )
    const links = new Map(
        [...modules.keys()].map((file) => [
            file,
            new Map(
                [...modules.keys()].map((other) => [
                    `./${other.slice(root.length + 5)}`,
                    other,
                ])
            ),
        ])
    )
    const { themes, diagnostics } = new PortableThemeExport({
        entry: 'lib',
        modules,
        links,
        root,
    }).export()
    assert.deepEqual(diagnostics, [])
    return { name, themes }
}

const UI = shipped('@acme/ui', {
    'src/tokens.ts': `${FACADE}export const uiTokens = tx.defineTokens({ color: { brand: tx.token(), brandSoft: tx.token() } })\n`,
    'src/theme.ts': `${FACADE}import { uiTokens } from './tokens.ts'
export const uiTheme = tx.createTheme(uiTokens, (t) => ({ color: { brand: ['#ff0000', '#770000'], brandSoft: t.color.brand } }), { defaultMode: 'dark' })
`,
})

const KIT = shipped('@beta/kit', {
    'src/kit.ts': `${FACADE}export const kitTokens = tx.defineTokens({ color: { accent: tx.token() } })
export const kitTheme = tx.createTheme(kitTokens, { color: { accent: '#00ff00' } })
`,
})

const cellsOf = (property: string): string[] => [
    ...declarationCells({ property, link: false }),
]

const FACTS = {
    'bg-brand': { key: 'backgroundColor', cells: cellsOf('backgroundColor') },
} as const

const compile = (
    app: Readonly<Record<string, string>>,
    linked: readonly LinkedThemes[] = [UI]
) => compileSources(app, FACTS, { linked })

const contractsOf = (tokens: readonly { contract: string }[]) => [
    ...new Set(tokens.map((token) => token.contract)),
]

describe('root election', () => {
    test("a tokenless app adopts the library's root, with its default mode", () => {
        const { theme, allCodes } = compile({
            'app.ts': `${FACADE}export const button = tx.style({ backgroundColor: 'bg-brand' })\n`,
        })
        assert.deepEqual(allCodes, [])
        assert.equal(theme.defaultMode, 'dark')
        assert.deepEqual(contractsOf(theme.tokens), [
            '@acme/ui:src/tokens.ts#uiTokens',
        ])
        assert.match(
            theme.tailwind,
            /--color-brand: var\(--tx-app-color-brand\)/u
        )
        assert.match(theme.values, /--tx-app-color-brand: #770000/u)
        // A derived value reads its own package's token, as the producer wrote it.
        assert.match(
            theme.values,
            /--tx-app-color-brand-soft: var\(--tx-app-color-brand\)/u
        )
    })

    test("an app root wins: the package's values follow its modes", () => {
        const { theme, allCodes } = compile({
            'app.ts': `${FACADE}export const tokens = tx.defineTokens({ color: { canvas: tx.token() } })
export const theme = tx.createTheme(tokens, { color: { canvas: ['#ffffff', '#000000'] } }, { defaultMode: 'light' })
`,
        })
        assert.deepEqual(allCodes, [])
        assert.equal(theme.defaultMode, 'light')
        assert.deepEqual(contractsOf(theme.tokens).sort(), [
            '@acme/ui:src/tokens.ts#uiTokens',
            'app.ts#tokens',
        ])
        assert.match(theme.values, /--tx-app-color-brand: #ff0000/u)
    })

    test('two packages offering a root, and none of the app: TX1608', () => {
        const { themeDiagnostics } = compile(
            { 'app.ts': `${FACADE}export const x = 1\n` },
            [UI, KIT]
        )
        assert.deepEqual(
            themeDiagnostics.map((diagnostic) => diagnostic.code),
            ['TX1608']
        )
        assert.match(themeDiagnostics[0]!.message, /@acme\/ui, @beta\/kit/u)
        assert.equal(themeDiagnostics[0]!.location, undefined)
    })
})

describe('tx.packageTokens()', () => {
    test("a re-theme replaces the package's family and may be the root", () => {
        for (const contract of [
            'ui',
            `tx.packageTokens('@acme/ui', 'src/tokens.ts#uiTokens')`,
        ]) {
            const { theme, allCodes, out } = compile({
                'app.ts': `${FACADE}const ui = tx.packageTokens('@acme/ui', 'uiTokens')
export const mine = tx.createTheme(${contract}, { color: { brand: '#00ff00', brandSoft: '#003300' } }, { defaultMode: 'light' })
`,
            })
            assert.deepEqual(allCodes, [], contract)
            assert.equal(theme.defaultMode, 'light')
            assert.match(theme.values, /--tx-app-color-brand: #00ff00/u)
            assert.doesNotMatch(theme.values, /#ff0000|#770000/u)
            assert.match(out('app.ts'), /^const ui = \{\}$/mu)
            assert.match(out('app.ts'), /themeFamily\("light"\)/u)
        }
    })

    test('an override varies the adopted package root, applied with its attrs()', () => {
        const { theme, allCodes } = compile({
            'app.ts': `${FACADE}const ui = tx.packageTokens('@acme/ui', 'uiTokens')
export const teal = tx.createThemeOverride(ui, { color: { brand: ['#0f8f86', '#4fd1c5'] } })
`,
        })
        assert.deepEqual(allCodes, [])
        assert.match(theme.values, /#0f8f86/u)
        assert.match(theme.values, /#4fd1c5/u)
    })

    test("a package token under the app's key becomes its class", () => {
        const { allCodes, out } = compile({
            'app.ts': `${FACADE}const ui = tx.packageTokens('@acme/ui', 'uiTokens')
export const button = tx.style({ backgroundColor: ui.color.brand })
`,
        })
        assert.deepEqual(allCodes, [])
        assert.equal(
            className(execute(out('app.ts')).button as never),
            'bg-brand'
        )
    })

    test('an unknown package, an unknown name and an ambiguous name are TX1602, listing the choices', () => {
        const twice = shipped('@acme/twice', {
            'src/a.ts': `${FACADE}export const tokens = tx.defineTokens({ color: { one: tx.token() } })
export const a = tx.createTheme(tokens, { color: { one: '#111111' } })
`,
            'src/b.ts': `${FACADE}export const tokens = tx.defineTokens({ color: { two: tx.token() } })
export const b = tx.createTheme(tokens, { color: { two: '#222222' } }, { root: false })
`,
        })
        const messageOf = (pkg: string, name: string) => {
            const { themeDiagnostics } = compile(
                {
                    'app.ts': `${FACADE}export const t = tx.createTheme(tx.packageTokens('${pkg}', '${name}'), { color: { two: '#333333' } })\n`,
                },
                [UI, twice]
            )
            // The family is not created, and both packages then offer a root (TX1608).
            assert.deepEqual(
                themeDiagnostics.map((diagnostic) => diagnostic.code),
                ['TX1602', 'TX1608']
            )
            assert.equal(themeDiagnostics[0]!.location?.file, 'app.ts')
            return themeDiagnostics[0]!.message
        }
        assert.match(
            messageOf('@nope/x', 'tokens'),
            /the linked packages are @acme\/twice, @acme\/ui/u
        )
        assert.match(
            messageOf('@acme/ui', 'other'),
            /its contracts are src\/tokens\.ts#uiTokens/u
        )
        assert.match(
            messageOf('@acme/twice', 'tokens'),
            /ambiguous.*write one of src\/a\.ts#tokens, src\/b\.ts#tokens/u
        )
        const { allCodes, theme } = compile(
            {
                'app.ts': `${FACADE}export const t = tx.createTheme(tx.packageTokens('@acme/twice', 'src/b.ts#tokens'), { color: { two: '#333333' } }, { root: false })\n`,
            },
            [twice]
        )
        assert.deepEqual(allCodes, [])
        assert.match(theme.values, /#333333/u)
    })
})

describe('collisions and tampering', () => {
    test('a local token named like a package token is TX1607, at the local token', () => {
        const { themeDiagnostics } = compile({
            'app.ts': `${FACADE}export const tokens = tx.defineTokens({ color: { brand: tx.token() } })
export const theme = tx.createTheme(tokens, { color: { brand: '#123456' } })
`,
        })
        assert.deepEqual(
            themeDiagnostics.map((diagnostic) => [
                diagnostic.code,
                diagnostic.location?.file,
            ]),
            [['TX1607', 'app.ts']]
        )
        assert.match(
            themeDiagnostics[0]!.message,
            /--color-brand is declared by app\.ts#tokens and by @acme\/ui:src\/tokens\.ts#uiTokens/u
        )
    })

    test('a family naming a contract its package does not ship is TX1706', () => {
        const tampered: LinkedThemes = {
            name: '@acme/ui',
            themes: {
                modules: UI.themes.modules.map((module) => ({
                    ...module,
                    contracts: [],
                })),
            },
        }
        const { themeDiagnostics } = compile(
            { 'app.ts': `${FACADE}export const x = 1\n` },
            [tampered]
        )
        assert.deepEqual(
            themeDiagnostics.map((diagnostic) => diagnostic.code),
            ['TX1706']
        )
    })
})

describe("post-load checks against the consumer's composed state", () => {
    const FX = shipped('@acme/fx', {
        'src/fx.ts': `${FACADE}export const fxTokens = tx.defineTokens({ textShadow: { glow: tx.token() }, spacing: { gutter: tx.token() } })
export const fxTheme = tx.createTheme(fxTokens, { textShadow: { glow: '0 0 2px #fff' }, spacing: { gutter: '1rem' } })
`,
    })
    const TEXT_SHADOW = {
        namespace: '--text-shadow',
        exposure: 'runtime',
        keys: ['textShadow'],
    } as const
    const check = (composed: typeof SURFACE) =>
        compileSources({ 'app.ts': `${FACADE}export const x = 1\n` }, FACTS, {
            linked: [FX],
            composed,
        }).program.diagnostics

    test("TX1251: no root or variant of the consumer's Tailwind reads a package namespace", () => {
        const diagnostics = check(SURFACE)
        assert.deepEqual(
            diagnostics.map((diagnostic) => [
                diagnostic.code,
                diagnostic.location,
            ]),
            [['TX1251', undefined]]
        )
        assert.match(
            diagnostics[0]!.message,
            /^@acme\/fx:src\/fx\.ts#fxTokens: textShadow is not a theme namespace of your Tailwind/u
        )
        assert.deepEqual(
            check({
                ...SURFACE,
                namespaces: [...SURFACE.namespaces, TEXT_SHADOW],
            }),
            []
        )
    })

    test("TX1265: a package namespace projected as runtime that a variant of the consumer's Tailwind resolves in", () => {
        const diagnostics = check({
            ...SURFACE,
            namespaces: [
                ...SURFACE.namespaces.filter(
                    (item) => item.namespace !== '--spacing'
                ),
                {
                    namespace: '--spacing',
                    exposure: 'build-static',
                    keys: ['padding'],
                },
                TEXT_SHADOW,
            ],
        })
        assert.deepEqual(
            diagnostics.map((diagnostic) => diagnostic.code),
            ['TX1265']
        )
        assert.match(
            diagnostics[0]!.message,
            /^@acme\/fx:src\/fx\.ts#fxTokens: --spacing/u
        )
    })
})
