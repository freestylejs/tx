/**
 * The config schema's value checks: each leaf's type, the strict invariants, signing-key descriptors, and every problem
 * of a config reported at once.
 */
import { describe, expect, test } from 'vitest'
import { normalizeConfig } from '../config/index.ts'
import { diagnosticsOf, ENTRY, problemsOf, SINGLE } from './support/config.ts'

describe('value checks', () => {
    test.each([
        [
            'css',
            { entries: { app: { css: 4, include: ['a'] } } },
            'entries.app.css: entries.app.css must be a non-empty string',
        ],
        [
            'include',
            { entries: { app: { css: 'a', include: 'src' } } },
            'entries.app.include: entries.app.include must be an array of non-empty strings',
        ],
        [
            'an empty output',
            { entries: { app: { ...ENTRY, output: '' } } },
            'entries.app.output: entries.app.output must be a non-empty string',
        ],
        [
            'packages',
            { ...SINGLE, packages: ['@a/ui', 1] },
            'packages: packages must be an array of non-empty strings',
        ],
        [
            'tailwindAutoSource',
            { entries: { app: { ...ENTRY, tailwindAutoSource: 'yes' } } },
            'entries.app.tailwindAutoSource: entries.app.tailwindAutoSource must be true or false',
        ],
        [
            'strict',
            { ...SINGLE, strict: 'on' },
            'strict: strict must be true, false or an object',
        ],
        [
            'strict.disableArbitraryLiteral',
            { ...SINGLE, strict: { disableArbitraryLiteral: 1 } },
            'strict.disableArbitraryLiteral: strict.disableArbitraryLiteral must be true or false',
        ],
        [
            'trust.packages',
            { ...SINGLE, trust: { packages: 'all' } },
            'trust.packages: trust.packages must be one of "adapter-only", "allow-signed-packages", "allow-listed-packages"',
        ],
        [
            'trust.builtIn',
            { ...SINGLE, trust: { builtIn: 'none' } },
            'trust.builtIn: trust.builtIn must be "adapter-certified"',
        ],
        [
            'dynamicValues.namespace',
            { ...SINGLE, dynamicValues: { namespace: 'app' } },
            'dynamicValues.namespace: dynamicValues.namespace must be "tx"',
        ],
        [
            'dynamicValues.mode',
            { ...SINGLE, dynamicValues: { mode: 'inline' } },
            'dynamicValues.mode: dynamicValues.mode must be one of "css-variable", "forbid"',
        ],
        [
            'build.minify',
            { ...SINGLE, build: { minify: 'true' } },
            'build.minify: build.minify must be true or false',
        ],
        [
            'typegen as a string',
            { ...SINGLE, typegen: '.tx' },
            'typegen: typegen must be an object',
        ],
        [
            'presets as an object',
            { ...SINGLE, presets: {} },
            'presets: presets must be an array',
        ],
        [
            'signing without a key file',
            { ...SINGLE, packagesPolicy: { signing: { keyId: 'k' } } },
            'packagesPolicy.signing.privateKeyFile: packagesPolicy.signing.privateKeyFile is required',
        ],
        [
            'a signing algorithm',
            {
                ...SINGLE,
                packagesPolicy: {
                    signing: {
                        keyId: 'k',
                        privateKeyFile: 'k.pem',
                        algorithm: 'rsa',
                    },
                },
            },
            'packagesPolicy.signing.algorithm: packagesPolicy.signing.algorithm must be "ed25519"',
        ],
    ])('%s', (_name, raw, expected) => {
        expect(problemsOf(raw)).toEqual([expected])
    })

    test.each([
        [
            'not an object',
            'key',
            'trust.packageSigningKeys.k: trust.packageSigningKeys.k must be an object',
        ],
        [
            'no publicKey',
            { packages: ['@a/ui'] },
            'trust.packageSigningKeys.k.publicKey: trust.packageSigningKeys.k.publicKey is required',
        ],
        [
            'an empty publicKey',
            { publicKey: '' },
            'trust.packageSigningKeys.k.publicKey: trust.packageSigningKeys.k.publicKey must be a non-empty string',
        ],
        [
            'another algorithm',
            { publicKey: 'p', algorithm: 'rsa' },
            'trust.packageSigningKeys.k.algorithm: trust.packageSigningKeys.k.algorithm must be "ed25519"',
        ],
        [
            'empty packages',
            { publicKey: 'p', packages: [] },
            'trust.packageSigningKeys.k.packages: trust.packageSigningKeys.k.packages must be a non-empty array of non-empty strings',
        ],
        [
            'an empty package name',
            { publicKey: 'p', packages: [''] },
            'trust.packageSigningKeys.k.packages: trust.packageSigningKeys.k.packages must be a non-empty array of non-empty strings',
        ],
    ])('signing key descriptor: %s', (_name, key, expected) => {
        expect(
            problemsOf({ ...SINGLE, trust: { packageSigningKeys: { k: key } } })
        ).toEqual([expected])
    })
})

describe('strict invariants', () => {
    test.each([
        [
            'utilities',
            { utilities: false },
            'strict.utilities: strict.utilities cannot be disabled; unclassified utilities always require the direct utilities field',
        ],
        [
            'variants',
            { variants: false },
            'strict.variants: strict.variants cannot be disabled; variant capability metadata is always enforced',
        ],
        [
            'contracts',
            { contracts: false },
            'strict.contracts: strict.contracts cannot be disabled; Style Contract validation always runs',
        ],
        [
            'duplicateTokenAuthority',
            { duplicateTokenAuthority: 'allow' },
            'strict.duplicateTokenAuthority: strict.duplicateTokenAuthority cannot be weakened; duplicate token authority is a build error',
        ],
    ])('%s cannot be weakened', (_name, strict, expected) => {
        expect(problemsOf({ ...SINGLE, strict })).toEqual([expected])
        expect(problemsOf({ ...SINGLE, presets: [{ strict }] })).toEqual([
            expected.replaceAll('strict.', 'presets[0].strict.'),
        ])
    })

    test('restating an invariant is allowed; strict: true is kept', () => {
        const strict = {
            utilities: true,
            variants: true,
            contracts: true,
            duplicateTokenAuthority: 'error',
        }
        expect(normalizeConfig({ ...SINGLE, strict }).strict).toEqual(strict)
        expect(normalizeConfig({ ...SINGLE, strict: true }).strict).toBe(true)
    })
})

describe('every problem at once', () => {
    test('one TxError over every problem, in traversal order', () => {
        const raw = {
            entries: { app: { ...ENTRY, ouput: 'x.css' } },
            strict: { utilities: false, disableArbitraryLiteral: 'never' },
            trust: { packageSigningKeys: { k: {} } },
            presets: [{ dynamicValues: { namespace: 'app' } }],
        }
        const diagnostics = diagnosticsOf(raw)
        expect(
            diagnostics.map((diagnostic) => diagnostic.details?.key)
        ).toEqual([
            'entries.app.ouput',
            'strict.utilities',
            'strict.disableArbitraryLiteral',
            'trust.packageSigningKeys.k.publicKey',
            'presets[0].dynamicValues.namespace',
        ])
        expect(
            diagnostics.every((diagnostic) => diagnostic.code === 'TX0001')
        ).toBe(true)
        expect(() => normalizeConfig(raw)).toThrow(
            /^TX0001: unknown config key entries\.app\.ouput; did you mean entries\.app\.output\?$/u
        )
    })
})
