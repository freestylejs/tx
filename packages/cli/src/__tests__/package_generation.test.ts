import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
    PackageReader,
    PackageSigner,
    TxError,
    type TxTrustConfig,
} from '@tailwind-x/model'
import {
    EntryPackages,
    LinkedWriter,
    OutputTransaction,
    type CommitFaults,
    type PackageSource,
} from '@tailwind-x/session'
import { tempProject } from '@tailwind-x/testkit'
import { test, vi } from 'vitest'

import { OutDirectory } from '../package/out_directory.ts'
import {
    PackagePublication,
    type PackageFiles,
} from '../package/package_publication.ts'

const snapshot = (directory: string) =>
    new Map(
        fs
            .readdirSync(directory, { recursive: true, encoding: 'utf8' })
            .sort()
            .flatMap((name) => {
                const file = path.join(directory, name)
                const stat = fs.statSync(file)
                return stat.isFile()
                    ? [
                          [
                              name,
                              {
                                  bytes: fs.readFileSync(file, 'utf8'),
                                  mtime: stat.mtimeMs,
                              },
                          ] as const,
                      ]
                    : []
            })
    )

const name = '@acme/ui'
const moduleId = 'src/card.ts'
const specifier = './dist/tx/app.txm'

function source(
    root: string,
    version: string,
    candidate: string
): PackageSource {
    return {
        entryId: 'app',
        identity: { name, version },
        prefix: null,
        tailwindVersion: '4.3.5',
        modules: [
            {
                moduleId,
                file: path.join(root, moduleId),
                candidates: [candidate],
                assignments: [['padding', candidate]],
                code: '',
                imports: [],
                exports: [],
                opaqueImports: false,
                resolved: new Map(),
                contracts: [],
            },
        ],
        themes: { modules: [] },
        cssCandidates: [],
        css: async () => '',
        authoredCss: async () => ({ css: '', tokenReads: [] }),
    }
}

function fixture() {
    const root = tempProject({})
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const signer = new PackageSigner(
        'release',
        privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    )
    const trust: TxTrustConfig = {
        packages: 'allow-signed-packages',
        packageSigningKeys: {
            release: {
                publicKey: publicKey
                    .export({ type: 'spki', format: 'pem' })
                    .toString(),
            },
        },
    }
    const generation = (version: string, candidate: string): PackageFiles => {
        const linked = new LinkedWriter(signer).write(
            source(root, version, candidate)
        )
        return {
            files: linked.files,
            owned: ['app.modules', 'app.sidecars'],
            commitPoints: [linked.index],
        }
    }
    const publish = async (packages: PackageFiles, faults?: CommitFaults) => {
        const out = await OutDirectory.resolve(
            root,
            'dist/tx',
            'package.linked'
        )
        return new PackagePublication(
            (dir) => new OutputTransaction(dir, faults)
        ).publish(root, [{ out, packages }])
    }
    const index = () =>
        new PackageReader().index(
            fs.readFileSync(path.join(root, specifier), 'utf8'),
            specifier
        )
    const read = async (overlap: () => Promise<void> = async () => undefined) =>
        new EntryPackages(root).prepare(
            [specifier],
            trust,
            {
                modules: new Map(),
                paths: new Map(),
                others: ['app.html'],
            },
            async () => {
                await overlap()
                return new Map([['app.html', name]])
            }
        )
    return { root, generation, publish, read, index }
}

test('a linked reader overlapping publication reselects one authenticated generation and unchanged index corruption is refused', async () => {
    const { root, generation, publish, read, index } = fixture()
    await publish(generation('1.0.0', 'p-4'))
    const old = index()
    let published = false
    const result = await read(async () => {
        if (published) return
        published = true
        await publish(generation('2.0.0', 'p-8'))
    })
    const current = index()
    assert.notEqual(
        current.modules[moduleId]?.file,
        old.modules[moduleId]?.file
    )
    assert.notEqual(
        current.sidecars.metadata?.file,
        old.sidecars.metadata?.file
    )
    assert.deepEqual(result.candidates, ['p-8'])
    assert.equal(
        result.packages[0]?.index.manifestDigest,
        current.manifestDigest
    )
    assert.equal(result.packages[0]?.metadata.version, '2.0.0')
    const shard = current.modules[moduleId]
    assert.ok(shard)
    assert.equal(
        fs.existsSync(
            path.join(root, 'dist/tx', old.modules[moduleId]?.file ?? 'missing')
        ),
        false
    )
    fs.writeFileSync(path.join(root, 'dist/tx', shard.file), '{}')
    await assert.rejects(
        read(),
        (error: unknown) =>
            error instanceof TxError && error.diagnostic.code === 'TX1601'
    )
})

test('a killed scratch publisher leaves the authenticated old generation readable until the index swap', async () => {
    const { root, generation, publish, read, index } = fixture()
    await publish(generation('1.0.0', 'p-4'))
    const old = index()
    const next = generation('2.0.0', 'p-8')
    const publication = pathToFileURL(
        path.resolve(import.meta.dirname, '../package/package_publication.ts')
    ).href
    const directory = pathToFileURL(
        path.resolve(import.meta.dirname, '../package/out_directory.ts')
    ).href
    const transaction = pathToFileURL(
        path.resolve(
            import.meta.dirname,
            '../../../session/src/commit/output_transaction.ts'
        )
    ).href
    const child = spawnSync(
        process.execPath,
        [
            '--conditions=@tailwind-x/source',
            '--input-type=module',
            '-e',
            `
        import { PackagePublication } from ${JSON.stringify(publication)};
        import { OutDirectory } from ${JSON.stringify(directory)};
        import { OutputTransaction } from ${JSON.stringify(transaction)};
        const root = process.argv[1];
        const packages = { files: new Map(JSON.parse(process.argv[2])), owned: ['app.modules','app.sidecars'], commitPoints: ['app.txm'] };
        const out = await OutDirectory.resolve(root, 'dist/tx', 'package.linked');
        await new PackagePublication(dir => new OutputTransaction(dir, (phase, file) => {
            if (phase === 'replace' && file.endsWith('/app.txm')) process.kill(process.pid, 'SIGKILL');
        })).publish(root, [{ out, packages }]);
    `,
            root,
            JSON.stringify([...next.files]),
        ],
        { encoding: 'utf8', timeout: 30_000 }
    )
    assert.equal(child.signal, 'SIGKILL', child.stderr)
    assert.equal(index().manifestDigest, old.manifestDigest)
    assert.deepEqual((await read()).candidates, ['p-4'])
    // A killed publisher cannot release its exclusive lock; recovery must be explicit after exit.
    const lock = path.join(root, 'dist/tx/.tx-publish.lock')
    assert.ok(fs.existsSync(lock))
    await assert.rejects(
        publish(next),
        (error: unknown) =>
            error instanceof TxError && error.diagnostic.code === 'TX0004'
    )
    fs.rmdirSync(lock)
    await publish(next)
    assert.deepEqual((await read()).candidates, ['p-8'])
    assert.deepEqual(
        new Map(
            [...snapshot(path.join(root, 'dist/tx'))].map(([file, item]) => [
                file,
                item.bytes,
            ])
        ),
        next.files
    )
}, 60_000)

test('caught cleanup rollback restores referenced payloads before the atomic old index and preserves bytes and mtimes', async () => {
    const { root, generation, publish, read, index } = fixture()
    await publish(generation('1.0.0', 'p-4'))
    const directory = path.join(root, 'dist/tx')
    fs.writeFileSync(path.join(directory, 'app.modules/stale.txm'), 'stale')
    // A whole second: Node.js 22 writes a file's times back only to the microsecond.
    const aged = new Date('2021-06-01T00:00:00Z')
    for (const file of snapshot(directory).keys())
        fs.utimesSync(path.join(directory, file), aged, aged)
    const before = snapshot(directory)
    const old = index()
    const next = generation('2.0.0', 'p-8')
    const observed: string[][] = []
    const failures: unknown[] = []
    let enter: () => void = () => undefined
    let release: () => void = () => undefined
    const entered = new Promise<void>((resolve) => {
        enter = resolve
    })
    const released = new Promise<void>((resolve) => {
        release = resolve
    })
    let pending: ReturnType<typeof read> | undefined
    const rename = fsp.rename.bind(fsp)
    const observer = vi
        .spyOn(fsp, 'rename')
        .mockImplementation(async (from, to) => {
            await rename(from, to)
            if (to === path.join(root, specifier)) {
                try {
                    observed.push([...(await read()).candidates])
                    if (observed.length === 1) {
                        pending = read(async () => {
                            enter()
                            await released
                        })
                        await Promise.race([entered, pending])
                    }
                } catch (error) {
                    failures.push(error)
                }
            }
        })
    const write = vi.spyOn(fsp, 'writeFile')
    try {
        await assert.rejects(
            publish(next, (phase, file) => {
                if (phase === 'cleanup' && file.endsWith('/stale.txm'))
                    throw new Error('cleanup fault after index backup deletion')
            }),
            /cleanup fault/
        )
        assert.equal(
            write.mock.calls.some(
                ([file]) => file === path.join(root, specifier)
            ),
            false
        )
        assert.deepEqual(failures, [])
        assert.deepEqual(observed, [['p-8'], ['p-4']])
        release()
        assert.ok(pending)
        assert.deepEqual((await pending).candidates, ['p-4'])
        assert.equal(index().manifestDigest, old.manifestDigest)
        assert.deepEqual(snapshot(directory), before)
    } finally {
        release()
        await pending?.catch(() => undefined)
        observer.mockRestore()
        write.mockRestore()
    }
})

test('a real post-commit lock release fault reports the committed generation and permits explicit recovery', async () => {
    const { root, generation, publish, read, index } = fixture()
    await publish(generation('1.0.0', 'p-4'))
    const directory = path.join(root, 'dist/tx')
    const lock = path.join(directory, '.tx-publish.lock')
    const old = index()
    const next = generation('2.0.0', 'p-8')
    const out = await OutDirectory.resolve(root, 'dist/tx', 'package.linked')
    class ReleaseFault extends OutputTransaction {
        override async commit() {
            const result = await super.commit()
            fs.chmodSync(directory, 0o555)
            return result
        }
    }
    try {
        const result = await new PackagePublication(
            (dir) => new ReleaseFault(dir)
        ).publish(root, [{ out, packages: next }])
        assert.equal(index().manifestDigest === old.manifestDigest, false)
        assert.deepEqual((await read()).candidates, ['p-8'])
        assert.equal(result.diagnostics.length, 1)
        assert.match(
            result.diagnostics[0]?.message ?? '',
            /committed.*cannot release package publication lock/u
        )
        assert.equal(result.diagnostics[0]?.code, 'TX1611')
        assert.ok(fs.existsSync(lock))
    } finally {
        fs.chmodSync(directory, 0o755)
    }
    const committed = snapshot(directory)
    await assert.rejects(
        publish(generation('3.0.0', 'p-12')),
        /cannot take package publication lock/u
    )
    assert.deepEqual(snapshot(directory), committed)
    assert.deepEqual((await read()).candidates, ['p-8'])
    fs.rmdirSync(lock)
    await publish(generation('3.0.0', 'p-12'))
    assert.deepEqual((await read()).candidates, ['p-12'])
    assert.equal(fs.existsSync(lock), false)
})

test('scratch reclamation enumerates a shared physical index directory once and preserves unrelated files', async () => {
    const root = tempProject({})
    const directory = path.join(root, 'dist/tx')
    fs.mkdirSync(directory, { recursive: true })
    fs.symlinkSync('tx', path.join(root, 'dist/alias'), 'dir')
    const scratch = [
        'app.txm.aaaaaaaaaaaa.tx-old',
        'admin.txm.bbbbbbbbbbbb.tx-tmp',
        'app.txm.cccccccccccc.tx-old.dddddddddddd.tx-tmp',
    ]
    const unrelated = [
        'README.md',
        'other.txm.aaaaaaaaaaaa.tx-old',
        'app.txm.aaaaaaaaaaaa.tx-old.note',
        'admin.txm.short.tx-tmp',
    ]
    for (const file of [...scratch, ...unrelated])
        fs.writeFileSync(path.join(directory, file), file)
    const before = snapshot(directory)
    const out = await OutDirectory.resolve(root, 'dist/tx', 'package.linked')
    const alias = await OutDirectory.resolve(
        root,
        'dist/alias',
        'package.linked'
    )
    const readdir = vi.spyOn(fsp, 'readdir')
    try {
        await new PackagePublication(
            (dir) => new OutputTransaction(dir)
        ).publish(root, [
            {
                out,
                packages: {
                    files: new Map([['app.txm', 'app']]),
                    owned: [],
                    commitPoints: ['app.txm'],
                },
            },
            {
                out: alias,
                packages: {
                    files: new Map([['admin.txm', 'admin']]),
                    owned: [],
                    commitPoints: ['admin.txm'],
                },
            },
        ])
        assert.equal(
            readdir.mock.calls.filter(
                ([file]) => file === directory || file === alias.path
            ).length,
            1
        )
        for (const file of scratch)
            assert.equal(fs.existsSync(path.join(directory, file)), false)
        const after = snapshot(directory)
        for (const file of unrelated)
            assert.deepEqual(after.get(file), before.get(file))
    } finally {
        readdir.mockRestore()
    }
})

test('competing publishers cannot enter the same output directory transaction', async () => {
    const { root, generation, publish, read } = fixture()
    await publish(generation('1.0.0', 'p-4'))
    const out = await OutDirectory.resolve(root, 'dist/tx', 'package.linked')
    let entered: () => void = () => undefined
    let release: () => void = () => undefined
    const ready = new Promise<void>((resolve) => {
        entered = resolve
    })
    const gate = new Promise<void>((resolve) => {
        release = resolve
    })
    class PausedTransaction extends OutputTransaction {
        override async commit() {
            entered()
            await gate
            return super.commit()
        }
    }
    const first = new PackagePublication(
        (dir) => new PausedTransaction(dir)
    ).publish(root, [{ out, packages: generation('2.0.0', 'p-8') }])
    try {
        await ready
        await assert.rejects(
            publish(generation('3.0.0', 'p-12')),
            (error: unknown) =>
                error instanceof TxError && error.diagnostic.code === 'TX0004'
        )
        assert.deepEqual((await read()).candidates, ['p-4'])
    } finally {
        release()
        await first
    }
    assert.deepEqual((await read()).candidates, ['p-8'])
})
