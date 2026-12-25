/**
 * The package ABI (architecture §13): canonical files and digests, the index's own
 * checks, authenticated shards and sidecars, and Ed25519 signatures.
 */
import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import {
    isNormalizedRelativePath,
    type PackageIndex,
    type PackageIndexBody,
    PackageContractsSchema,
    PackageFiles,
    packageIndexBody,
    PackageMetadataSchema,
    type PackageModuleShard,
    PackageReader,
    PackageSigner,
    TxError,
    verifyPackageSignature,
} from '../index.ts'

const ENTRY = 'app'
const MODULE = 'src/button.ts'

const shard: PackageModuleShard = {
    format: 1,
    txAbi: 1,
    package: '@acme/ui',
    version: '1.2.0',
    moduleId: MODULE,
    module: {
        candidates: ['bg-red-500', 'p-4'],
        assignments: [
            ['background-color', 'bg-red-500'],
            ['padding', 'p-4'],
        ],
    },
}
const metadata = {
    format: 1,
    txAbi: 1,
    package: '@acme/ui',
    version: '1.2.0',
    tailwindPrefix: null,
    tailwindVersion: '4.3.3',
} as const

function packageOf(): { index: PackageIndex; files: Map<string, string> } {
    const shardFile = PackageFiles.moduleShard(
        ENTRY,
        MODULE,
        PackageFiles.digest(shard)
    )
    const metadataFile = PackageFiles.sidecar(
        ENTRY,
        'metadata',
        PackageFiles.digest(metadata)
    )
    const body: PackageIndexBody = {
        format: 1,
        txAbi: 1,
        package: '@acme/ui',
        version: '1.2.0',
        producerEntryKind: 'logical',
        modules: {
            [MODULE]: {
                file: shardFile,
                digest: PackageFiles.digest(shard),
                dependencies: [],
                sidecars: ['metadata'],
            },
        },
        sidecars: {
            metadata: {
                kind: 'metadata',
                file: metadataFile,
                digest: PackageFiles.digest(metadata),
            },
        },
        exports: { Button: { modules: [MODULE], imports: {} } },
        imports: {},
    }
    const index = { ...body, manifestDigest: PackageFiles.digest(body) }
    return {
        index,
        files: new Map([
            [PackageFiles.index(ENTRY), PackageFiles.text(index)],
            [shardFile, PackageFiles.text(shard)],
            [metadataFile, PackageFiles.text(metadata)],
        ]),
    }
}

const reader = new PackageReader()

function txError(run: () => unknown): TxError {
    try {
        run()
    } catch (error) {
        if (error instanceof TxError) return error
        throw error
    }
    throw new Error('expected a TxError')
}

describe('package files', () => {
    test('names come from the entry id and module ids; text is canonical JSON with a final newline', () => {
        expect(PackageFiles.index(ENTRY)).toBe('app.txm')
        expect(
            PackageFiles.moduleShard(ENTRY, MODULE, PackageFiles.digest(shard))
        ).toMatch(/^app\.modules\/[0-9a-f]{24}-[0-9a-f]{64}\.txm$/u)
        expect(
            PackageFiles.sidecar(
                ENTRY,
                PackageFiles.sidecarId('tokens', MODULE),
                PackageFiles.digest({ tokens: [] })
            )
        ).toMatch(/^app\.sidecars\/tokens-[0-9a-f]{24}-[0-9a-f]{64}\.txm$/u)
        expect(PackageFiles.text({ b: 1, a: [2, 1] })).toBe(
            '{\n  "a": [\n    2,\n    1\n  ],\n  "b": 1\n}\n'
        )
    })

    test('a digest does not depend on key order, and changes with any value', () => {
        expect(PackageFiles.digest({ a: 1, b: 2 })).toBe(
            PackageFiles.digest({ b: 2, a: 1 })
        )
        expect(PackageFiles.digest({ a: 1, b: 2 })).not.toBe(
            PackageFiles.digest({ a: 1, b: 3 })
        )
    })

    test('module ids and routed files are relative, normalized paths', () => {
        for (const good of ['src/a.ts', 'a.ts', 'app.modules/x.txm'])
            expect(isNormalizedRelativePath(good)).toBe(true)
        for (const bad of [
            '',
            '/abs.ts',
            '../up.ts',
            'a/../b.ts',
            'a//b.ts',
            './a.ts',
            'a\\b.ts',
        ])
            expect(isNormalizedRelativePath(bad)).toBe(false)
    })
})

describe('the reader', () => {
    test('reads back the index, the shard and a sidecar it authenticates', () => {
        const { index, files } = packageOf()
        const read = reader.index(files.get('app.txm')!, 'app.txm')
        expect(read).toEqual(index)
        const reference = read.modules[MODULE]!
        expect(
            reader.moduleShard(
                files.get(reference.file)!,
                reference.file,
                read,
                MODULE,
                reference
            )
        ).toEqual(shard)
        const sidecar = read.sidecars.metadata!
        expect(
            reader.sidecar(
                files.get(sidecar.file)!,
                sidecar.file,
                read,
                sidecar,
                PackageMetadataSchema
            )
        ).toEqual(metadata)
    })

    test('text that is not JSON is TX1602; a wrong shape is TX1601', () => {
        expect(
            txError(() => reader.index('{', 'app.txm')).diagnostic.code
        ).toBe('TX1602')
        const { index } = packageOf()
        expect(
            txError(() =>
                reader.index(JSON.stringify({ ...index, txAbi: 2 }), 'app.txm')
            ).diagnostic.code
        ).toBe('TX1601')
        expect(
            txError(() =>
                reader.index(JSON.stringify({ ...index, extra: 1 }), 'app.txm')
            ).diagnostic.code
        ).toBe('TX1601')
    })

    test('an index whose content does not match its manifestDigest is TX1601', () => {
        const { index } = packageOf()
        const tampered = {
            ...index,
            exports: { Button: { modules: [MODULE], imports: { other: '*' } } },
        }
        const error = txError(() =>
            reader.index(JSON.stringify(tampered), 'app.txm')
        )
        expect(error.diagnostic.code).toBe('TX1601')
        expect(error.diagnostic.message).toMatch(/manifestDigest/u)
    })

    test.each([
        [
            'an unknown dependency',
            (body: PackageIndexBody) => ({
                ...body,
                modules: {
                    [MODULE]: {
                        ...body.modules[MODULE]!,
                        dependencies: ['src/none.ts'],
                    },
                },
            }),
        ],
        [
            'an unknown sidecar',
            (body: PackageIndexBody) => ({
                ...body,
                modules: {
                    [MODULE]: {
                        ...body.modules[MODULE]!,
                        sidecars: ['tokens:000000000000000000000000'],
                    },
                },
            }),
        ],
        [
            'an export of an unknown module',
            (body: PackageIndexBody) => ({
                ...body,
                exports: { Button: { modules: ['src/none.ts'], imports: {} } },
            }),
        ],
        [
            'an escaping module file',
            (body: PackageIndexBody) => ({
                ...body,
                modules: {
                    [MODULE]: {
                        ...body.modules[MODULE]!,
                        file: '../outside.txm',
                    },
                },
            }),
        ],
        [
            'no metadata sidecar',
            (body: PackageIndexBody) => ({ ...body, sidecars: {} }),
        ],
        [
            'an invalid name',
            (body: PackageIndexBody) => ({ ...body, package: 'Acme UI' }),
        ],
        [
            'an invalid version',
            (body: PackageIndexBody) => ({ ...body, version: '1.2' }),
        ],
    ])('%s is TX1601, even under a matching digest', (_name, change) => {
        const body = change(packageIndexBody(packageOf().index))
        const index = { ...body, manifestDigest: PackageFiles.digest(body) }
        expect(
            txError(() => reader.index(JSON.stringify(index), 'app.txm'))
                .diagnostic.code
        ).toBe('TX1601')
    })

    test('a shard whose bytes changed, or that names another module or package, is TX1601', () => {
        const { index } = packageOf()
        const reference = index.modules[MODULE]!
        const changed = {
            ...shard,
            module: { ...shard.module, candidates: ['bg-blue-500', 'p-4'] },
        }
        expect(
            txError(() =>
                reader.moduleShard(
                    JSON.stringify(changed),
                    'x',
                    index,
                    MODULE,
                    reference
                )
            ).diagnostic.code
        ).toBe('TX1601')
        const other = { ...shard, moduleId: 'src/card.ts' }
        expect(
            txError(() =>
                reader.moduleShard(JSON.stringify(other), 'x', index, MODULE, {
                    ...reference,
                    digest: PackageFiles.digest(other),
                })
            ).diagnostic.message
        ).toMatch(/shard of src\/card\.ts/u)
        const foreign = { ...shard, package: '@evil/ui' }
        expect(
            txError(() =>
                reader.moduleShard(
                    JSON.stringify(foreign),
                    'x',
                    index,
                    MODULE,
                    {
                        ...reference,
                        digest: PackageFiles.digest(foreign),
                    }
                )
            ).diagnostic.message
        ).toMatch(/belongs to @evil\/ui/u)
    })

    test('a contracts sidecar decodes with its schema', () => {
        const contracts = {
            format: 1,
            txAbi: 1,
            package: '@acme/ui',
            version: '1.2.0',
            contracts: [
                {
                    module: MODULE,
                    exportName: 'buttonContract',
                    name: 'Button',
                    keys: ['padding'],
                },
            ],
        }
        const { index } = packageOf()
        const reference = {
            kind: 'contracts' as const,
            file: 'f',
            digest: PackageFiles.digest(contracts),
        }
        expect(
            reader.sidecar(
                JSON.stringify(contracts),
                'f',
                index,
                reference,
                PackageContractsSchema
            )
        ).toEqual(contracts)
    })
})

describe('signatures', () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const privatePem = privateKey
        .export({ type: 'pkcs8', format: 'pem' })
        .toString()
    const publicPem = publicKey
        .export({ type: 'spki', format: 'pem' })
        .toString()

    test('an Ed25519 signature verifies under its public key and fails under any change', () => {
        const { index } = packageOf()
        const body = packageIndexBody(index)
        const signature = new PackageSigner('release', privatePem).sign(
            body,
            index.manifestDigest
        )
        expect(signature).toMatchObject({
            algorithm: 'ed25519',
            keyId: 'release',
        })
        expect(
            verifyPackageSignature(
                body,
                index.manifestDigest,
                signature,
                publicPem
            )
        ).toBe(true)
        expect(
            verifyPackageSignature(
                { ...body, version: '1.2.1' },
                index.manifestDigest,
                signature,
                publicPem
            )
        ).toBe(false)
        const other = generateKeyPairSync('ed25519')
            .publicKey.export({ type: 'spki', format: 'pem' })
            .toString()
        expect(
            verifyPackageSignature(body, index.manifestDigest, signature, other)
        ).toBe(false)
        expect(
            verifyPackageSignature(
                body,
                index.manifestDigest,
                { ...signature, value: `${signature.value} ` },
                publicPem
            )
        ).toBe(false)
    })

    test('a key that is not Ed25519 is TX1606', () => {
        const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 })
            .privateKey.export({ type: 'pkcs8', format: 'pem' })
            .toString()
        expect(
            txError(() => new PackageSigner('release', rsa)).diagnostic.code
        ).toBe('TX1606')
        expect(
            txError(() => new PackageSigner('release', 'not a key')).diagnostic
                .code
        ).toBe('TX1606')
    })
})
