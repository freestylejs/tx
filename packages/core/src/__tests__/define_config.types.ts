/**
 * Type test, checked by `tsc` over the package: `defineConfig` accepts the `entries` form and every documented key, and
 * the editor rejects a misspelt key, a removed alias (`sources`, top-level `css`/`include`), a key the CSS entry owns
 * and a key that does not exist.
 */
import { defineConfig, type TxPresetInput } from '@tailwind-x/core/config'

const preset: TxPresetInput = {
    packages: ['@acme/base'],
    build: { minify: true },
}

export const single = defineConfig({
    entries: {
        app: {
            css: './src/app.css',
            include: ['./src/**/*.{ts,tsx}'],
            exclude: ['./src/**/*.test.ts'],
            output: './tx-build/styles.css',
            theme: './src/theme.ts#appTheme',
        },
    },
    presets: [preset],
    strict: { disableArbitraryLiteral: true },
    packages: ['@acme/ui'],
    packagesPolicy: {
        signing: {
            algorithm: 'ed25519',
            keyId: 'release',
            privateKeyFile: './keys/release.pem',
        },
    },
    typegen: { output: '.tx', splitByDomain: true, documentation: true },
    trust: {
        builtIn: 'adapter-certified',
        packages: 'allow-listed-packages',
        packageAllowlist: ['@acme/ui'],
        packageSigningKeys: {
            release: {
                algorithm: 'ed25519',
                publicKey: 'PEM',
                packages: ['@acme/ui'],
            },
        },
    },
    dynamicValues: { mode: 'css-variable', namespace: 'tx' },
})

export const multiple = defineConfig({
    defaultEntry: 'app',
    entries: {
        app: {
            css: './src/app.css',
            include: ['./src/app/**/*.tsx'],
            cssCandidates: ['underline'],
        },
        admin: {
            css: './src/admin.css',
            include: ['./src/admin/**/*.tsx'],
            tailwindAutoSource: true,
        },
    },
})

export const topLevelShorthand = defineConfig({
    // @ts-expect-error top-level single-entry shorthand is not accepted; use `entries`.
    css: './src/app.css',
    include: ['./src/**/*.tsx'],
})

export const sourcesAlias = defineConfig({
    entries: {
        app: {
            css: './src/app.css',
            // @ts-expect-error `sources` is not accepted; use `include`.
            sources: ['./src/**/*.tsx'],
        },
    },
})

export const misspelt = defineConfig({
    entries: {
        app: {
            css: './src/app.css',
            include: ['./src/**/*.tsx'],
            // @ts-expect-error `ouput` is not a key (`output` is).
            ouput: './dist/app.css',
        },
    },
})

export const cssOwned = defineConfig({
    entries: {
        app: {
            css: './src/app.css',
            include: ['./src/**/*.tsx'],
        },
    },
    // @ts-expect-error variants and utilities are declared in the CSS entry (`@custom-variant`, `@utility`).
    extend: { variants: {} },
})

export const cacheKey = defineConfig({
    entries: {
        app: {
            css: './src/app.css',
            include: ['./src/**/*.tsx'],
        },
    },
    // @ts-expect-error the store has no setting.
    cache: { dir: '.cache' },
})

export const wrongValue = defineConfig({
    entries: {
        app: {
            css: './src/app.css',
            include: ['./src/**/*.tsx'],
        },
    },
    // @ts-expect-error the namespace is fixed to `tx`.
    dynamicValues: { namespace: 'app' },
})
