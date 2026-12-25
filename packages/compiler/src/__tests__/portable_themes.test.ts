/**
 * The producer's portable themes: a library's own Token Contracts and Theme Families from its IR, with
 * package-relative origins, authored values (a static reference as its token path, natives unresolved), the root
 * election as `producerRoot`, keyframes kept, and no Theme Override. Each record parses with its sidecar schema. A
 * family on a contract that is not the package's own is TX1601.
 */
import assert from 'node:assert/strict'
import { analyzeModule, type ModuleAnalysis } from '@tailwind-x/frontend'
import { PackageThemesSchema, PackageTokensSchema } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { PortableThemeExport } from '../index.ts'

const FACADE = `import { tx } from '@tailwind-x/core'\n`
const ROOT = '/work/acme'

function exported(sources: Readonly<Record<string, string>>) {
    const modules = new Map<string, ModuleAnalysis>(
        Object.entries(sources).map(([file, text]) => [
            `${ROOT}/${file}`,
            analyzeModule(text, { fileName: `${ROOT}/${file}` }),
        ])
    )
    const links = new Map(
        [...modules.keys()].map((file) => [
            file,
            new Map(
                [...modules.keys()].map((other) => [
                    `./${other.slice(ROOT.length + 5)}`,
                    other,
                ])
            ),
        ])
    )
    return new PortableThemeExport({
        entry: 'app',
        modules,
        links,
        root: ROOT,
    }).export()
}

const TOKENS = `${FACADE}export const tokens = tx.defineTokens({
    color: { brand: tx.token(), accent: tx.token(), palette: { 500: tx.token() } },
    font: { body: tx.token({ override: 'tailwind-default' }) },
    animate: { wiggle: tx.token() },
})
`

const THEME = `${FACADE}import { tokens } from './tokens.ts'
export const theme = tx.createTheme(tokens, {
    color: {
        brand: ['#ffffff', '#000000'],
        accent: tokens.color.brand,
        palette: { 500: tx.css.cssValue\`color-mix(in oklab, \${tokens.color.brand} 50%, white)\` },
    },
    font: { body: { family: ['Inter', 'ui-sans-serif'] } },
    animate: {
        wiggle: tx.css.animation({
            value: 'wiggle 1s ease-in-out infinite',
            keyframes: { from: { transform: 'rotate(-3deg)' }, to: { transform: 'rotate(3deg)' } },
        }),
    },
}, { defaultMode: 'dark' })
export const quiet = tx.createTheme(tokens, (t) => ({
    color: { brand: t.native.color('zinc-200'), accent: t.color.brand, palette: { 500: '#777' } },
    font: { body: { family: ['Georgia'] } },
    animate: { wiggle: tx.css.animation({ value: 'none', keyframes: {} }) },
}), { root: false })
export const brand = tx.createThemeOverride(theme, { color: { brand: '#ff0000' } })
`

describe('portable themes', () => {
    test('contracts and families, package-relative, as authored, with the root election and keyframes', () => {
        const { themes, diagnostics } = exported({
            'src/tokens.ts': TOKENS,
            'src/theme.ts': THEME,
        })
        assert.deepEqual(diagnostics, [])
        assert.deepEqual(
            themes.modules.map((module) => module.moduleId),
            ['src/theme.ts', 'src/tokens.ts']
        )
        const [theme, tokens] = themes.modules
        assert.deepEqual(tokens!.families, [])
        assert.deepEqual(
            tokens!.contracts.map((contract) => contract.id),
            ['src/tokens.ts#tokens']
        )
        const color = tokens!.contracts[0]!.groups.entries[0]!
        assert.deepEqual(color, {
            name: 'color',
            value: {
                kind: 'group',
                entries: [
                    {
                        name: 'brand',
                        value: { kind: 'token', override: false },
                    },
                    {
                        name: 'accent',
                        value: { kind: 'token', override: false },
                    },
                    {
                        name: 'palette',
                        value: {
                            kind: 'group',
                            entries: [
                                {
                                    name: '500',
                                    value: { kind: 'token', override: false },
                                },
                            ],
                        },
                    },
                ],
            },
        })
        assert.deepEqual(tokens!.contracts[0]!.groups.entries[1]!.value, {
            kind: 'group',
            entries: [
                { name: 'body', value: { kind: 'token', override: true } },
            ],
        })

        // The override is not shipped; the families are sorted by id.
        assert.deepEqual(
            theme!.families.map((family) => [
                family.id,
                family.contract,
                family.producerRoot,
                family.defaultMode,
            ]),
            [
                ['src/theme.ts#quiet', 'src/tokens.ts#tokens', false, 'system'],
                ['src/theme.ts#theme', 'src/tokens.ts#tokens', true, 'dark'],
            ]
        )
        const values = theme!.families[1]!.values.entries
        const colors = values[0]!.value as unknown as {
            entries: { name: string; value: unknown }[]
        }
        assert.deepEqual(colors.entries, [
            {
                name: 'brand',
                value: {
                    kind: 'pair',
                    light: { kind: 'literal', value: '#ffffff' },
                    dark: { kind: 'literal', value: '#000000' },
                },
            },
            {
                name: 'accent',
                value: { kind: 'token', path: ['color', 'brand'] },
            },
            {
                name: 'palette',
                value: {
                    kind: 'values',
                    entries: [
                        {
                            name: '500',
                            value: {
                                kind: 'cssValue',
                                quasis: [
                                    'color-mix(in oklab, ',
                                    ' 50%, white)',
                                ],
                                refs: [
                                    { kind: 'token', path: ['color', 'brand'] },
                                ],
                            },
                        },
                    ],
                },
            },
        ])
        assert.deepEqual(values[2]!.value, {
            kind: 'values',
            entries: [
                {
                    name: 'wiggle',
                    value: {
                        kind: 'animation',
                        value: 'wiggle 1s ease-in-out infinite',
                        keyframes: [
                            {
                                selector: 'from',
                                declarations: [
                                    {
                                        property: 'transform',
                                        value: 'rotate(-3deg)',
                                    },
                                ],
                            },
                            {
                                selector: 'to',
                                declarations: [
                                    {
                                        property: 'transform',
                                        value: 'rotate(3deg)',
                                    },
                                ],
                            },
                        ],
                    },
                },
            ],
        })
        // The builder form: a native stays by name, a builder path is a token path.
        const quiet = theme!.families[0]!.values.entries[0]!
            .value as unknown as {
            entries: { name: string; value: unknown }[]
        }
        assert.deepEqual(quiet.entries.slice(0, 2), [
            {
                name: 'brand',
                value: { kind: 'native', namespace: 'color', name: 'zinc-200' },
            },
            {
                name: 'accent',
                value: { kind: 'token', path: ['color', 'brand'] },
            },
        ])

        // Each record parses with its sidecar schema, and nothing names the root or the entry.
        const identity = {
            format: 1,
            txAbi: 1,
            package: '@acme/ui',
            version: '1.0.0',
        } as const
        assert.deepEqual(
            PackageTokensSchema.parse(
                { ...identity, contracts: tokens!.contracts },
                '$'
            ),
            { ...identity, contracts: tokens!.contracts }
        )
        assert.deepEqual(
            PackageThemesSchema.parse(
                { ...identity, families: theme!.families },
                '$'
            ),
            { ...identity, families: theme!.families }
        )
        const text = JSON.stringify(themes)
        assert.ok(
            !text.includes(ROOT) &&
                !text.includes('acme"') &&
                !text.includes('"app"')
        )
    })

    test("a family on a contract that is not the package's own is TX1601", () => {
        // A contract no module-scope const holds never reaches the producer: the frontend refuses it (TX1003).
        const { themes, diagnostics } = exported({
            'src/theme.ts': `${FACADE}import { other } from '@acme/base'
export const theme = tx.createTheme(other, { color: { brand: '#fff' } })
`,
        })
        assert.deepEqual(themes.modules, [])
        assert.deepEqual(
            diagnostics.map((diagnostic) => [
                diagnostic.code,
                diagnostic.location?.file,
            ]),
            [['TX1601', `${ROOT}/src/theme.ts`]]
        )
        assert.match(
            diagnostics[0]!.message,
            /src\/theme\.ts#theme themes a Token Contract that is not this package's own/u
        )
    })
})
