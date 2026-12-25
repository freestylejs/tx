import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { describe, onTestFinished, test, vi } from 'vitest'
import {
    type CommitPhase,
    OutputTransaction,
} from '../commit/output_transaction.ts'
import { tempProject as project } from '@tailwind-x/testkit'

const OLD = new Date('2021-06-01T00:00:00Z')

/** A project with two previous outputs, aged so a rewrite would show in their mtimes. */
function withOutputs() {
    const root = project({
        'dist/app.css': '.old-app{}',
        'dist/admin.css': '.old-admin{}',
    })
    for (const name of ['dist/app.css', 'dist/admin.css'])
        fs.utimesSync(path.join(root, name), OLD, OLD)
    return root
}

/** Every file under `root`, relative, with its bytes and mtime. */
function snapshot(root: string): Record<string, string> {
    const out: Record<string, string> = {}
    const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
                out[`${path.relative(root, full)}/`] = 'directory'
                walk(full)
            } else
                out[path.relative(root, full)] =
                    `${fs.readFileSync(full, 'utf8')} @${fs.statSync(full).mtimeMs}`
        }
    }
    walk(root)
    return out
}

function stageAll(transaction: OutputTransaction) {
    transaction.stage('dist/app.css', '.new-app{}', 'entries.app.output')
    transaction.stage('dist/admin.css', '.new-admin{}', 'entries.admin.output')
    transaction.stage('out/new/extra.css', '.extra{}', 'entries.extra.output')
}

describe('transactional commit (architecture §9 D6, I9)', () => {
    test('a commit replaces every output; unchanged bytes keep their mtime', async () => {
        const root = withOutputs()
        const transaction = new OutputTransaction(root)
        transaction.stage('dist/app.css', '.old-app{}', 'entries.app.output')
        transaction.stage(
            'dist/admin.css',
            '.new-admin{}',
            'entries.admin.output'
        )
        const result = await transaction.commit()
        assert.deepEqual(result.unchanged, [path.join(root, 'dist/app.css')])
        assert.deepEqual(result.written, [path.join(root, 'dist/admin.css')])
        assert.equal(
            fs.statSync(path.join(root, 'dist/app.css')).mtimeMs,
            OLD.getTime()
        )
        assert.equal(
            fs.readFileSync(path.join(root, 'dist/admin.css'), 'utf8'),
            '.new-admin{}'
        )
        assert.deepEqual(fs.readdirSync(path.join(root, 'dist')).sort(), [
            'admin.css',
            'app.css',
        ])
    })

    const phases: CommitPhase[] = ['stage', 'backup', 'replace']
    for (const phase of phases)
        for (const at of [0, 1, 2])
            test(`a fault at ${phase} of output ${at} leaves every previous byte and mtime, and nothing new`, async () => {
                const root = withOutputs()
                const before = snapshot(root)
                let seen = 0
                const transaction = new OutputTransaction(root, (failing) => {
                    if (failing !== phase) return
                    if (seen++ === at) throw new Error(`injected ${phase}`)
                })
                stageAll(transaction)
                await assert.rejects(transaction.commit(), (error: unknown) => {
                    assert.ok(error instanceof TxError)
                    assert.equal(error.diagnostic.code, 'TX0004')
                    assert.match(
                        error.message,
                        new RegExp(`injected ${phase}`, 'u')
                    )
                    return true
                })
                assert.deepEqual(snapshot(root), before)
            })

    for (const at of [0, 1])
        test(`cleanup failure ${at} restores all previous bytes and mtimes after any earlier backup deletion`, async () => {
            const root = withOutputs()
            const before = snapshot(root)
            let seen = 0
            const transaction = new OutputTransaction(root, (phase) => {
                if (phase === 'cleanup' && seen++ === at)
                    throw new Error('injected cleanup')
            })
            stageAll(transaction)
            await assert.rejects(transaction.commit(), (error: unknown) => {
                assert.ok(error instanceof TxError)
                assert.equal(error.diagnostics.length, 1)
                for (const diagnostic of error.diagnostics) {
                    assert.equal(diagnostic.code, 'TX0004')
                    assert.match(diagnostic.message, /injected cleanup/u)
                }
                return true
            })
            assert.deepEqual(snapshot(root), before)
        })

    /** Two outputs replaced and one stale generated file removed, in one commit. */
    function withStale() {
        const root = withOutputs()
        fs.mkdirSync(path.join(root, '.tx/types/old'), { recursive: true })
        fs.writeFileSync(path.join(root, '.tx/types/old/stale.d.ts'), 'stale')
        fs.writeFileSync(path.join(root, '.tx/env.d.ts'), 'env')
        fs.utimesSync(path.join(root, '.tx/types/old/stale.d.ts'), OLD, OLD)
        return root
    }

    function stageWithRemoval(transaction: OutputTransaction) {
        transaction.stage('dist/app.css', '.new-app{}', 'entries.app.output')
        transaction.stage('.tx/env.d.ts', 'env 2', 'typegen.output')
        transaction.remove('.tx/types/old/stale.d.ts', 'typegen.output')
        transaction.remove('.tx/types/gone/absent.d.ts', 'typegen.output')
    }

    test('a removal goes with the commit, and the directories it empties go after it', async () => {
        const root = withStale()
        const transaction = new OutputTransaction(root)
        stageWithRemoval(transaction)
        const result = await transaction.commit()
        assert.deepEqual(result.removed, [
            path.join(root, '.tx/types/old/stale.d.ts'),
        ])
        assert.deepEqual(result.written, [
            path.join(root, '.tx/env.d.ts'),
            path.join(root, 'dist/app.css'),
        ])
        assert.equal(fs.existsSync(path.join(root, '.tx/types/old')), false)
        assert.deepEqual(fs.readdirSync(path.join(root, '.tx')), ['env.d.ts'])
    })

    for (const phase of phases)
        for (const at of phase === 'stage' ? [0, 1] : [0, 1, 2])
            test(`with a removal, a fault at ${phase} of step ${at} leaves every previous byte and mtime`, async () => {
                const root = withStale()
                const before = snapshot(root)
                let seen = 0
                const transaction = new OutputTransaction(root, (failing) => {
                    if (failing !== phase) return
                    if (seen++ === at) throw new Error(`injected ${phase}`)
                })
                stageWithRemoval(transaction)
                await assert.rejects(transaction.commit(), /injected/u)
                assert.deepEqual(snapshot(root), before)
            })

    test('a file both written and removed, or a removal outside the root, is TX0004', () => {
        const transaction = new OutputTransaction(withOutputs())
        transaction.stage('.tx/env.d.ts', '', 'typegen.output')
        for (const file of ['.tx/env.d.ts', '../escape.d.ts', '.'])
            assert.throws(
                () => transaction.remove(file, 'typegen.output'),
                (error: unknown) =>
                    error instanceof TxError &&
                    error.diagnostic.code === 'TX0004'
            )
    })

    test('an output outside the root, or two entries writing one file, is TX0004 before anything is written', () => {
        const root = withOutputs()
        const transaction = new OutputTransaction(root)
        assert.throws(
            () => transaction.stage('../escape.css', '', 'entries.app.output'),
            (error: unknown) =>
                error instanceof TxError && error.diagnostic.code === 'TX0004'
        )
        transaction.stage('dist/app.css', '', 'entries.app.output')
        assert.throws(
            () =>
                transaction.stage('./dist/app.css', '', 'entries.admin.output'),
            (error: unknown) =>
                error instanceof TxError &&
                error.diagnostic.code === 'TX0004' &&
                /entries\.admin\.output overlaps/u.test(error.message)
        )
    })

    for (const operation of ['write', 'remove'] as const)
        test(`a symbolic-link escape in an output ${operation} fails before any output changes`, async () => {
            const root = withOutputs()
            const outside = project({ 'foreign.css': '.foreign{}' })
            fs.symlinkSync(outside, path.join(root, 'linked'), 'dir')
            const before = snapshot(outside)
            const transaction = new OutputTransaction(root)
            transaction.stage(
                'dist/app.css',
                '.new-app{}',
                'entries.app.output'
            )
            if (operation === 'write')
                transaction.stage(
                    'linked/new/output.css',
                    '.escaped{}',
                    'entries.extra.output'
                )
            else transaction.remove('linked/foreign.css', 'stale output')
            await assert.rejects(
                transaction.commit(),
                (error: unknown) =>
                    error instanceof TxError &&
                    error.diagnostic.code === 'TX0004'
            )
            assert.equal(
                fs.readFileSync(path.join(root, 'dist/app.css'), 'utf8'),
                '.old-app{}'
            )
            assert.deepEqual(snapshot(outside), before)
        })

    for (const operation of ['write', 'remove'] as const)
        test(`an internal directory alias cannot overlap an output ${operation}`, async () => {
            const root = withOutputs()
            fs.symlinkSync(
                path.join(root, 'dist'),
                path.join(root, 'linked'),
                'dir'
            )
            const before = snapshot(path.join(root, 'dist'))
            const transaction = new OutputTransaction(root)
            transaction.stage(
                'dist/app.css',
                '.new-app{}',
                'entries.app.output'
            )
            if (operation === 'write')
                transaction.stage(
                    'linked/app.css',
                    '.other{}',
                    'entries.other.output'
                )
            else transaction.remove('linked/app.css', 'stale output')
            await assert.rejects(
                transaction.commit(),
                (error: unknown) =>
                    error instanceof TxError &&
                    error.diagnostic.code === 'TX0004'
            )
            assert.deepEqual(snapshot(path.join(root, 'dist')), before)
        })

    test('an internal directory symlink can publish a distinct output', async () => {
        const root = withOutputs()
        fs.symlinkSync(
            path.join(root, 'dist'),
            path.join(root, 'linked'),
            'dir'
        )
        const transaction = new OutputTransaction(root)
        transaction.stage(
            'linked/extra.css',
            '.inside{}',
            'entries.extra.output'
        )
        await transaction.commit()
        assert.equal(
            fs.readFileSync(path.join(root, 'dist/extra.css'), 'utf8'),
            '.inside{}'
        )
    })
})

/** The commit's hard links refused as a filesystem without them refuses them (Windows Node on a WSL path: ENOTSUP). */
function withoutHardLinks() {
    const link = vi
        .spyOn(fsp, 'link')
        .mockRejectedValue(
            Object.assign(
                new Error('ENOTSUP: operation not supported on socket, link'),
                { code: 'ENOTSUP' }
            )
        )
    onTestFinished(() => link.mockRestore())
    return link
}

describe('the commit point (a linked package index) goes last', () => {
    test('every other output is replaced first, then every commit point, then the removals', async () => {
        const root = project({
            'dist/tx/app.txm': 'old index',
            'dist/tx/app.modules/old.txm': 'stale shard',
        })
        const order: string[] = []
        const transaction = new OutputTransaction(root, (phase, file) => {
            if (phase === 'replace') order.push(path.relative(root, file))
        })
        // Staged in an order that UTF-8 order would not fix: the indexes sort before their shards and sidecars.
        transaction.stage('dist/a/admin.txm', 'admin index', 'package.linked', {
            commitPoint: true,
        })
        transaction.stage('dist/tx/app.txm', 'new index', 'package.linked', {
            commitPoint: true,
        })
        transaction.stage(
            'dist/tx/app.modules/card.txm',
            'shard',
            'package.linked'
        )
        transaction.stage(
            'dist/z/admin.modules/b.txm',
            'shard',
            'package.linked'
        )
        transaction.stage('dist/precompiled/app.js', 'js', 'package.linked')
        transaction.remove('dist/tx/app.modules/old.txm', 'package.linked')
        await transaction.commit()
        assert.deepEqual(
            order,
            [
                'dist/precompiled/app.js',
                'dist/tx/app.modules/card.txm',
                'dist/z/admin.modules/b.txm',
                'dist/a/admin.txm',
                'dist/tx/app.txm',
                'dist/tx/app.modules/old.txm',
            ].map((file) => file.split('/').join(path.sep))
        )
        assert.equal(
            fs.readFileSync(path.join(root, 'dist/tx/app.txm'), 'utf8'),
            'new index'
        )
    })
})

describe('transactional commit on a filesystem without hard links', () => {
    test('every output is replaced through a copied backup, and no backup is left', async () => {
        const root = withOutputs()
        const link = withoutHardLinks()
        const transaction = new OutputTransaction(root)
        stageAll(transaction)
        await transaction.commit()
        assert.ok(link.mock.calls.length >= 2, 'the commit tried a hard link')
        assert.equal(
            fs.readFileSync(path.join(root, 'dist/app.css'), 'utf8'),
            '.new-app{}'
        )
        assert.equal(
            fs.readFileSync(path.join(root, 'dist/admin.css'), 'utf8'),
            '.new-admin{}'
        )
        assert.deepEqual(fs.readdirSync(path.join(root, 'dist')).sort(), [
            'admin.css',
            'app.css',
        ])
    })

    // Outputs before the failing one are already replaced: the rollback puts their copied backups back.
    for (const at of [1, 2])
        test(`a fault at replace of output ${at} restores every previous byte and mtime from the copies`, async () => {
            const root = withOutputs()
            const before = snapshot(root)
            withoutHardLinks()
            let seen = 0
            const transaction = new OutputTransaction(root, (phase) => {
                if (phase === 'replace' && seen++ === at)
                    throw new Error('injected replace')
            })
            stageAll(transaction)
            await assert.rejects(transaction.commit(), /injected replace/u)
            assert.deepEqual(snapshot(root), before)
        })

    test('a link output is backed up as a link and restored as one', async () => {
        const root = withOutputs()
        fs.writeFileSync(path.join(root, 'shared.css'), '.shared{}')
        fs.symlinkSync('../shared.css', path.join(root, 'dist/linked.css'))
        withoutHardLinks()
        let seen = 0
        // The link is replaced first; the next output fails, so the rollback puts the copied link back.
        const transaction = new OutputTransaction(root, (phase) => {
            if (phase === 'replace' && seen++ === 1)
                throw new Error('injected replace')
        })
        transaction.stage('dist/linked.css', '.new{}', 'entries.app.output')
        transaction.stage('dist/zz.css', '.zz{}', 'entries.zz.output')
        await assert.rejects(transaction.commit(), /injected replace/u)
        assert.equal(
            fs.readlinkSync(path.join(root, 'dist/linked.css')),
            '../shared.css'
        )
        assert.equal(fs.existsSync(path.join(root, 'dist/zz.css')), false)
        assert.equal(
            fs.readFileSync(path.join(root, 'shared.css'), 'utf8'),
            '.shared{}'
        )
    })
})
