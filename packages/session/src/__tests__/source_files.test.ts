import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { StageClock } from '../pipeline/stage_clock.ts'
import { isModuleFile, SourceFiles } from '../project/source_files.ts'
import { tempProject as project } from '@tailwind-x/testkit'

const isTx0004 = (error: unknown) =>
    error instanceof TxError && error.diagnostic.code === 'TX0004'

describe('entry source files (configuration include / exclude)', () => {
    test('include minus exclude, absolute, in UTF-8 order; dependency and VCS directories are never sources', async () => {
        const root = project({
            'src/b.tsx': '',
            'src/a.ts': '',
            'src/a.test.ts': '',
            'src/page.html': '',
            'src/node_modules/lib/index.ts': '',
            'src/.git/hooks/x.ts': '',
            'other/c.ts': '',
        })
        const files = await new SourceFiles(root).match(
            ['./src/**/*.{ts,tsx,html}', 'src/.git/**/*.ts'],
            ['./src/**/*.test.ts'],
            'entries.app'
        )
        assert.deepEqual(
            files.map((file) => path.relative(root, file)),
            ['src/a.ts', 'src/b.tsx', 'src/page.html']
        )
        assert.deepEqual(files.map(isModuleFile), [true, true, false])
    })

    test('a pattern leaving the root is TX0004 naming the key', async () => {
        const root = project({ 'src/a.ts': '' })
        for (const pattern of [
            '../x/**/*.ts',
            path.join(path.dirname(root), '*.ts'),
        ])
            await assert.rejects(
                new SourceFiles(root).match([pattern], [], 'entries.app'),
                (error: unknown) =>
                    isTx0004(error) &&
                    /entries\.app\.include/u.test((error as Error).message)
            )
    })

    test('a symlinked source file is TX0004', async () => {
        const root = project({ 'src/a.ts': '', 'real/b.ts': '' })
        fs.symlinkSync(
            path.join(root, 'real/b.ts'),
            path.join(root, 'src/b.ts')
        )
        await assert.rejects(
            new SourceFiles(root).match(['src/**/*.ts'], [], 'entries.app'),
            (error: unknown) =>
                isTx0004(error) &&
                /symbolic link/u.test((error as Error).message)
        )
    })
})

describe('stage clock (I15: stage lines sum to at most the wall time)', () => {
    test('consecutive stages; parallel work inside a stage counts once', async () => {
        let now = 0
        const clock = new StageClock(() => now)
        clock.start('start')
        now += 30
        await clock.stage('analyze', async () => {
            now += 10
            await Promise.all([1, 2, 3].map(async () => undefined))
            clock.note('modules', 3)
        })
        now += 5
        const { stages, wallMs } = clock.finish()
        assert.deepEqual(
            stages.map((stage) => [stage.stage, stage.ms]),
            [
                ['start', 30],
                ['analyze', 10],
            ]
        )
        assert.equal(stages[1]!.notes.modules, 3)
        assert.equal(wallMs, 45)
        assert.ok(stages.reduce((sum, stage) => sum + stage.ms, 0) <= wallMs)
    })

    test('a stage resumed after one that started inside it times the rest of its work, once', async () => {
        let now = 0
        const clock = new StageClock(() => now)
        await clock.stage('app: types', async () => {
            now += 4
            clock.resume('app: types')
            await clock.stage('app: knowledge', () => {
                now += 20
            })
            now += 1
            clock.resume('app: types')
            now += 7
            clock.note('catalogue', 'rendered')
        })
        const { stages, wallMs } = clock.finish()
        assert.deepEqual(
            stages.map((stage) => [stage.stage, stage.ms, stage.notes]),
            [
                ['app: types', 4, {}],
                ['app: knowledge', 20, {}],
                [
                    'app: types',
                    7,
                    {
                        'resumed after': 'app: knowledge',
                        catalogue: 'rendered',
                    },
                ],
            ]
        )
        assert.equal(wallMs, 32)
        assert.ok(stages.reduce((sum, stage) => sum + stage.ms, 0) <= wallMs)
    })
})
