/**
 * The config schema: `entries`, defaults, entry ids, unknown keys at every level (with the nearest key), presets,
 * package unions and idempotence. Value checks and invariants are in `config_values.test.ts`.
 */
import { describe, expect, test } from 'vitest'
import { normalizeConfig } from '../config/index.ts'
import { diagnosticsOf, ENTRY, problemsOf, SINGLE } from './support/config.ts'

describe('entries form', () => {
    test('one entry under entries: defaultEntry is its id, output defaults to dist/<id>.css, include is kept', () => {
        expect(normalizeConfig(SINGLE)).toEqual({
            defaultEntry: 'app',
            entries: {
                app: {
                    css: './src/app.css',
                    include: ['src/**/*.tsx'],
                    packages: [],
                    output: 'dist/app.css',
                },
            },
        })
    })

    test('one entry with its optional fields and a named default entry', () => {
        const config = normalizeConfig({
            defaultEntry: 'web',
            entries: {
                web: {
                    ...ENTRY,
                    exclude: ['src/**/*.test.tsx'],
                    output: './tx-build/styles.css',
                    theme: './src/theme.ts#appTheme',
                },
            },
        })
        expect(config.defaultEntry).toBe('web')
        expect(config.entries).toEqual({
            web: {
                css: './src/app.css',
                include: ['src/**/*.tsx'],
                exclude: ['src/**/*.test.tsx'],
                packages: [],
                output: './tx-build/styles.css',
                theme: './src/theme.ts#appTheme',
            },
        })
    })

    test('an entries map: the first entry is the default; every entry field is kept', () => {
        const config = normalizeConfig({
            entries: {
                admin: { css: './admin.css', include: ['admin/**'] },
                app: {
                    css: './app.css',
                    include: ['app/**'],
                    cssCandidates: ['underline'],
                    tailwindAutoSource: true,
                },
            },
        })
        expect(config.defaultEntry).toBe('admin')
        expect(config.entries).toEqual({
            admin: {
                css: './admin.css',
                include: ['admin/**'],
                packages: [],
                output: 'dist/admin.css',
            },
            app: {
                css: './app.css',
                include: ['app/**'],
                packages: [],
                cssCandidates: ['underline'],
                tailwindAutoSource: true,
                output: 'dist/app.css',
            },
        })
        expect(
            normalizeConfig({
                defaultEntry: 'b',
                entries: { a: ENTRY, b: ENTRY },
            }).defaultEntry
        ).toBe('b')
    })

    test.each([
        ['missing entries', {}, ['entries: entries is required']],
        [
            'top-level single-entry shorthand is rejected',
            { css: './a.css', include: ['src/**'] },
            [
                'css: unknown config key css',
                'include: unknown config key include',
                'entries: entries is required',
            ],
        ],
        [
            'sources alias on an entry is rejected',
            { entries: { app: { css: './a.css', sources: ['src/**'] } } },
            [
                'entries.app.sources: unknown config key entries.app.sources',
                'entries.app.include: entries.app.include is required',
            ],
        ],
        [
            'no entries',
            { entries: {} },
            ['entries: config contains no entries'],
        ],
        [
            'an unknown default entry',
            { defaultEntry: 'web', entries: { app: ENTRY } },
            ['defaultEntry: unknown default entry web'],
        ],
        [
            'an entry without include',
            { entries: { app: { css: './a.css' } } },
            ['entries.app.include: entries.app.include is required'],
        ],
        [
            'an entry without css',
            { entries: { app: { include: ['a'] } } },
            ['entries.app.css: entries.app.css is required'],
        ],
        [
            'not an object',
            [SINGLE],
            [': tx.config.ts must export a config object'],
        ],
    ])('%s', (_name, raw, expected) => {
        expect(problemsOf(raw)).toEqual(expected)
    })

    test.each(['', '.', '..', 'a/b', 'a b', 'é'])(
        'entry id %j is not a safe facade segment',
        (id) => {
            expect(problemsOf({ entries: { [id]: ENTRY } })).toEqual([
                `entries.${id}: invalid entry id ${JSON.stringify(id)}; entry ids must be one safe facade path segment`,
            ])
        }
    )
})

describe('unknown keys at every level', () => {
    test.each([
        [
            'root',
            { ...SINGLE, defualtEntry: 'app' },
            'defualtEntry: unknown config key defualtEntry; did you mean defaultEntry?',
        ],
        [
            'entry',
            { entries: { app: { ...ENTRY, exlude: [] } } },
            'entries.app.exlude: unknown config key entries.app.exlude; did you mean entries.app.exclude?',
        ],
        [
            'extend is not a key (the CSS entry declares variants and utilities)',
            {
                ...SINGLE,
                extend: { variants: { kid: { value: '[&>*]' } } },
            },
            'extend: unknown config key extend',
        ],
        [
            'txModule is not an entry field (the compiler reads the tailwind-x facade)',
            { entries: { app: { ...ENTRY, txModule: './tx.ts' } } },
            'entries.app.txModule: unknown config key entries.app.txModule',
        ],
        [
            'trust.projectDeclared is not a key',
            { ...SINGLE, trust: { projectDeclared: true } },
            'trust.projectDeclared: unknown config key trust.projectDeclared',
        ],
        [
            'strict.declaredMetadata is not a key',
            { ...SINGLE, strict: { declaredMetadata: true } },
            'strict.declaredMetadata: unknown config key strict.declaredMetadata',
        ],
        [
            'strict',
            { ...SINGLE, strict: { disableArbitraryLiterals: true } },
            'strict.disableArbitraryLiterals: unknown config key strict.disableArbitraryLiterals; did you mean strict.disableArbitraryLiteral?',
        ],
        [
            'a signing key',
            {
                ...SINGLE,
                trust: {
                    packageSigningKeys: {
                        k: { publicKey: 'p', package: ['a'] },
                    },
                },
            },
            'trust.packageSigningKeys.k.package: unknown config key trust.packageSigningKeys.k.package; did you mean trust.packageSigningKeys.k.packages?',
        ],
        [
            'a preset',
            { ...SINGLE, presets: [{ typegen: { outptu: '.tx' } }] },
            'presets[0].typegen.outptu: unknown config key presets[0].typegen.outptu; did you mean presets[0].typegen.output?',
        ],
        [
            'a nested preset',
            { ...SINGLE, presets: [{ presets: [{ entries: {} }] }] },
            'presets[0].presets[0].entries: unknown config key presets[0].presets[0].entries',
        ],
        [
            'cache is not a key',
            { ...SINGLE, cache: { dir: '.cache' } },
            'cache: unknown config key cache',
        ],
        [
            'an entry field at the top level',
            { ...SINGLE, sources: ['a'] },
            'sources: unknown config key sources',
        ],
    ])('%s', (_name, raw, expected) => {
        expect(problemsOf(raw)).toEqual([expected])
    })

    test('the suggestion names the rename', () => {
        expect(
            diagnosticsOf({ entries: { app: { ...ENTRY, ouput: 'x' } } })[0]
        ).toMatchObject({
            code: 'TX0001',
            details: { key: 'entries.app.ouput' },
            suggestedResolution:
                'Rename entries.app.ouput to entries.app.output, or remove it.',
        })
        expect(
            diagnosticsOf({ ...SINGLE, cache: {} })[0]?.suggestedResolution
        ).toBe('Remove cache.')
    })
})

describe('presets and packages', () => {
    test('presets apply depth-first in array order; explicit values apply last', () => {
        const config = normalizeConfig({
            ...SINGLE,
            presets: [
                {
                    presets: [
                        { typegen: { output: '.inner', documentation: false } },
                    ],
                    typegen: { output: '.outer' },
                },
                { typegen: { splitByDomain: true }, build: { minify: false } },
            ],
            build: { minify: true },
        })
        expect(config.typegen).toEqual({
            output: '.outer',
            documentation: false,
            splitByDomain: true,
        })
        expect(config.build).toEqual({ minify: true })
        expect(config).not.toHaveProperty('presets')
    })

    test('strict objects merge member by member; a boolean replaces', () => {
        const config = normalizeConfig({
            ...SINGLE,
            presets: [{ strict: { disableArbitraryLiteral: true } }],
            strict: { utilities: true },
        })
        expect(config.strict).toEqual({
            disableArbitraryLiteral: true,
            utilities: true,
        })
        expect(
            normalizeConfig({
                ...SINGLE,
                presets: [{ strict: { disableArbitraryLiteral: true } }],
                strict: true,
            }).strict
        ).toBe(true)
    })

    test('shared and entry packages form a stable exact union, presets included', () => {
        const config = normalizeConfig({
            presets: [{ packages: ['@a/base', '@a/ui'] }],
            packages: ['@a/ui', '@a/icons'],
            entries: {
                app: { ...ENTRY, packages: ['@a/charts', '@a/base'] },
                admin: { ...ENTRY },
            },
        })
        expect(config.packages).toEqual(['@a/base', '@a/ui', '@a/icons'])
        expect(config.entries.app?.packages).toEqual([
            '@a/base',
            '@a/ui',
            '@a/icons',
            '@a/charts',
        ])
        expect(config.entries.admin?.packages).toEqual([
            '@a/base',
            '@a/ui',
            '@a/icons',
        ])
    })
})

describe('idempotence', () => {
    test.each([
        ['one entry', SINGLE],
        [
            'every key',
            {
                presets: [
                    {
                        packages: ['@a/base'],
                        strict: { disableArbitraryLiteral: true },
                        presets: [{ build: { minify: true } }],
                    },
                ],
                strict: { disableArbitraryLiteral: false, utilities: true },
                packages: ['@a/ui'],
                packagesPolicy: {
                    signing: {
                        algorithm: 'ed25519',
                        keyId: 'release',
                        privateKeyFile: './keys/release.pem',
                    },
                },
                typegen: {
                    output: '.tx',
                    splitByDomain: true,
                    documentation: false,
                },
                trust: {
                    builtIn: 'adapter-certified',
                    packages: 'allow-listed-packages',
                    packageAllowlist: ['@a/ui'],
                    packageSigningKeys: {
                        release: { publicKey: 'PEM', packages: ['@a/ui'] },
                    },
                },
                dynamicValues: { mode: 'css-variable', namespace: 'tx' },
                defaultEntry: 'admin',
                entries: {
                    app: {
                        css: './app.css',
                        include: ['app/**'],
                        exclude: ['**/*.test.ts'],
                        packages: ['@a/charts'],
                        cssCandidates: ['underline'],
                        tailwindAutoSource: false,
                        theme: './t.ts#theme',
                    },
                    admin: {
                        css: './admin.css',
                        include: ['admin/**'],
                        output: './out/admin.css',
                    },
                },
            },
        ],
    ])('%s: normalizing a normalized config changes nothing', (_name, raw) => {
        const once = normalizeConfig(raw)
        expect(normalizeConfig(once)).toEqual(once)
        expect(normalizeConfig(JSON.parse(JSON.stringify(once)))).toEqual(once)
    })
})
