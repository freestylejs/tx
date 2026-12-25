/** Which files on disk are a config's former CSS outputs: the record, its guards and what a transaction then removes. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { sha256 } from '@tailwind-x/model'
import {
    type ProjectFiles,
    tempProject,
    writeProjectFiles,
} from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import {
    type FormerOutputs,
    type OutputConfig,
    OutputOwnership,
} from '../commit/output_ownership.ts'
import type { UnresolvedImport } from '../commit/output_record.ts'
import { OutputTransaction } from '../commit/output_transaction.ts'

const CONFIG = 'export default {}\n'

/** A project that is its repository's root. */
const repository = (files: ProjectFiles = {}): string =>
    tempProject({
        '.git/HEAD': 'ref: refs/heads/main\n',
        'tx.config.ts': CONFIG,
        ...files,
    })

function configOf(
    root: string,
    outputs: Readonly<Record<string, string>>,
    digest: string | null = sha256(JSON.stringify(outputs))
): OutputConfig {
    return {
        file: path.join(root, 'tx.config.ts'),
        digest,
        entries: () =>
            Object.entries(outputs).map(([id, output]) => ({
                id,
                output: path.resolve(root, output),
            })),
    }
}

interface Run {
    readonly former?: FormerOutputs
    /** Every file the entries are built from, absolute, and those they load by name; by default the same. */
    readonly inputs?: readonly string[]
    readonly loads?: readonly string[]
    readonly generated?: string
    /** `CommittedEntry.unresolved` of every entry. */
    readonly unresolved?: readonly UnresolvedImport[]
}

/** The publication of the entries `bytes` names; `null` bytes are CSS that a bundler serves. */
function publicationOf(
    root: string,
    config: OutputConfig,
    bytes: Readonly<Record<string, string | null>>,
    {
        former = 'remove',
        inputs = [],
        loads,
        generated = '.tx',
        unresolved = [],
    }: Run = {}
) {
    return new OutputOwnership(
        root,
        path.join(root, generated),
        config
    ).publication(
        config.entries().flatMap(({ id, output }) => {
            const text = bytes[id]
            return text === undefined
                ? []
                : [
                      {
                          entry: id,
                          css:
                              text === null
                                  ? null
                                  : { file: output, bytes: text },
                          inputs: [...inputs, ...(loads ?? [])],
                          loads: loads ?? inputs,
                          unresolved,
                      },
                  ]
        }),
        former
    )
}

async function publish(...args: Parameters<typeof publicationOf>) {
    const transaction = new OutputTransaction(args[0])
    const publication = await publicationOf(...args)
    publication.stage(transaction)
    return transaction.commit()
}

const recordFile = (root: string): string => {
    const name = fs
        .readdirSync(path.join(root, '.tx/.internal'))
        .find((item) => item.startsWith('outputs.'))
    assert.ok(name)
    return path.join(root, '.tx/.internal', name)
}

describe('former CSS outputs', () => {
    test('a former output goes in the commit that publishes its successor', async () => {
        const root = repository()
        await publish(root, configOf(root, { app: './a.css' }), { app: 'x' })
        const result = await publish(root, configOf(root, { app: './b.css' }), {
            app: 'x',
        })
        assert.deepEqual(result.removed, [path.join(root, 'a.css')])
        assert.equal(fs.readFileSync(path.join(root, 'b.css'), 'utf8'), 'x')
    })

    test('one config text that writes other outputs in another environment keeps them all; its next edit ends that', async () => {
        const root = repository()
        const brand = (output: string, text: string) =>
            publish(root, configOf(root, { app: output }, sha256(text)), {
                app: 'x',
            })
        await brand('./a.css', 'one')
        assert.deepEqual((await brand('./b.css', 'one')).removed, [])
        assert.deepEqual((await brand('./a.css', 'one')).removed, [])
        assert.deepEqual((await brand('./a.css', 'two')).removed, [
            path.join(root, 'b.css'),
        ])
        assert.deepEqual((await brand('./b.css', 'two')).removed, [])
        assert.ok(fs.existsSync(path.join(root, 'a.css')))
    })

    test('a config given as data removes nothing, and what it loads stays', async () => {
        const root = repository({ 'kit/tx.config.ts': CONFIG })
        const kit = path.join(root, 'kit')
        const bytes = { app: 'x' }
        await publish(kit, configOf(kit, { app: './a.css' }), bytes)
        for (const [output, css] of [
            ['./a.css', 'x'],
            ['./b.css', 'x'],
            ['./c.css', null],
        ] as const)
            await publish(
                root,
                configOf(root, { app: output }, null),
                { app: css },
                { inputs: [path.join(kit, 'a.css')] }
            )
        assert.ok(fs.existsSync(path.join(root, 'a.css')))
        await publish(kit, configOf(kit, { app: './b.css' }), bytes)
        assert.ok(fs.existsSync(path.join(kit, 'a.css')))
    })

    test('a project alone, with no repository or workspace known, removes nothing until one is', async () => {
        for (const marker of [
            ['.git/HEAD', 'ref: refs/heads/main\n'],
            ['pnpm-workspace.yaml', 'packages: ["packages/*"]\n'],
            ['package.json', '{ "workspaces": ["packages/*"] }\n'],
            ['.git', 'gitdir: /work/repo/.git/worktrees/one\n'],
        ] as const) {
            const top = tempProject({
                'packages/kit/tx.config.ts': CONFIG,
                'packages/web/tx.config.ts': CONFIG,
                'package.json': '{}\n',
                // A submodule: what belongs with it is in the repository above.
                'packages/kit/.git': 'gitdir: ../../.git/modules/kit\n',
            })
            const [kit, web] = ['kit', 'web'].map((name) =>
                path.join(top, 'packages', name)
            ) as [string, string]
            const bytes = { app: 'x' }
            const build = (output: string) =>
                publish(kit, configOf(kit, { app: output }), bytes)
            const read = (files: readonly string[]) =>
                publish(web, configOf(web, { app: './w.css' }), bytes, {
                    inputs: files,
                })
            const a = path.join(kit, 'a.css')
            await build('./a.css')
            await read([a])
            await build('./b.css')
            await read([])
            await build('./b.css')
            assert.ok(fs.existsSync(a), 'neither is known')
            await read([a])
            writeProjectFiles(top, { [marker[0]]: marker[1] })
            await build('./b.css')
            assert.ok(fs.existsSync(a), 'the other package needs it')
            await read([])
            await build('./b.css')
            assert.equal(fs.existsSync(a), false, marker[0])
        }
    })

    test('a record that is malformed, or names a path outside the project, removes nothing', async () => {
        const outside = tempProject({ 'a.css': 'x' })
        const root = repository()
        await publish(root, configOf(root, { app: './a.css' }), { app: 'x' })
        const file = recordFile(root)
        const text = fs.readFileSync(file, 'utf8')
        const away = path.relative(root, path.join(outside, 'a.css'))
        for (const tampered of [
            '{',
            text.replace('"format":1', '"format":2'),
            text.replace(
                '"a.css"',
                JSON.stringify(away.split(path.sep).join('/'))
            ),
            text.replace(
                '"a.css"',
                JSON.stringify(
                    path.join(outside, 'a.css').split(path.sep).join('/')
                )
            ),
        ]) {
            fs.writeFileSync(file, tampered)
            const result = await publish(
                root,
                configOf(root, { app: './b.css' }),
                { app: 'x' }
            )
            assert.deepEqual(result.removed, [])
        }
        assert.ok(fs.existsSync(path.join(outside, 'a.css')))
        assert.ok(fs.existsSync(path.join(root, 'a.css')))
    })

    test('a project in a directory below keeps what it published, and so does a config renamed since', async () => {
        const root = repository({ 'apps/web/tx.config.ts': CONFIG })
        const web = path.join(root, 'apps/web')
        const bytes = { app: 'x' }
        await publish(root, configOf(root, { app: './apps/web/a.css' }), bytes)
        await publish(web, configOf(web, { app: './a.css' }), bytes)
        await publish(root, configOf(root, { app: './b.css' }), bytes)
        assert.ok(fs.existsSync(path.join(web, 'a.css')))

        // Renamed, its record is still its project's: what that loads may not go before its next build.
        await publish(root, configOf(root, { app: './apps/web/a.css' }), bytes)
        fs.renameSync(
            path.join(web, 'tx.config.ts'),
            path.join(web, 'tx.web.config.ts')
        )
        await publish(root, configOf(root, { app: './b.css' }), bytes)
        assert.ok(fs.existsSync(path.join(web, 'a.css')))
    })

    test('a project in a directory above keeps what it published, outside the repository below it, whatever directory its generated root is', async () => {
        for (const generated of ['.tx', 'types', 'types/tx', 'src/gen/tx']) {
            const root = tempProject({
                'tx.config.ts': CONFIG,
                'apps/web/.git/HEAD': 'ref: refs/heads/main\n',
                'apps/web/tx.config.ts': CONFIG,
            })
            const web = path.join(root, 'apps/web')
            const bytes = { app: 'x' }
            await publish(web, configOf(web, { app: './a.css' }), bytes)
            await publish(
                root,
                configOf(root, { app: './apps/web/a.css' }),
                bytes,
                { generated }
            )
            await publish(web, configOf(web, { app: './b.css' }), bytes)
            assert.ok(fs.existsSync(path.join(web, 'a.css')), generated)
        }
    })

    test('an output in a `node_modules` stays: no record names what loads it there', async () => {
        const root = repository({ 'tx.config.ts': CONFIG })
        const inside = 'node_modules/.cache/tx/a.css'
        await publish(root, configOf(root, { app: `./${inside}` }), {
            app: 'x',
        })
        for (const output of ['./b.css', './c.css'])
            await publish(root, configOf(root, { app: output }), { app: 'x' })
        assert.ok(fs.existsSync(path.join(root, inside)))
        assert.equal(fs.existsSync(path.join(root, 'b.css')), false)
    })

    test('whatever case spells its `node_modules`', async () => {
        const root = repository({ 'NODE_MODULES/kept/.keep': '' })
        // Only where case does not tell files apart is the directory reached by its usual name.
        if (!fs.existsSync(path.join(root, 'node_modules/kept'))) return
        await publish(root, configOf(root, { app: './node_modules/a.css' }), {
            app: 'x',
        })
        await publish(root, configOf(root, { app: './b.css' }), { app: 'x' })
        assert.ok(fs.existsSync(path.join(root, 'NODE_MODULES/a.css')))
    })

    test('a file whose bytes were there before the config first published it is no output TX wrote: it stays', async () => {
        for (const [before, stays] of [
            ['x', true],
            ['other bytes', false],
        ] as const) {
            const root = repository({ 'out/old.css': before })
            await publish(root, configOf(root, { app: './out/old.css' }), {
                app: 'x',
            })
            await publish(root, configOf(root, { app: './b.css' }), {
                app: 'x',
            })
            assert.equal(fs.existsSync(path.join(root, 'out/old.css')), stays)
        }
    })

    test('two projects whose configs share a generated root and a name have a record each', async () => {
        const root = repository({ 'child/tx.config.ts': CONFIG })
        const child = path.join(root, 'child')
        await publish(
            root,
            configOf(root, { app: './out/old.css' }),
            {
                app: 'x',
            },
            { generated: 'child/.tx' }
        )
        // A copy the child's user made; the child never wrote it.
        writeProjectFiles(child, { 'out/old.css': 'x' })
        await publish(child, configOf(child, { app: './new/new.css' }), {
            app: 'x',
        })
        assert.ok(fs.existsSync(path.join(child, 'out/old.css')))
        assert.ok(fs.existsSync(path.join(root, 'out/old.css')))
        await publish(
            root,
            configOf(root, { app: './out/other.css' }),
            {
                app: 'x',
            },
            { generated: 'child/.tx' }
        )
        assert.equal(fs.existsSync(path.join(root, 'out/old.css')), false)
    })

    describe('what a project of the same repository loads', () => {
        const projects = () => {
            const root = repository({
                'kit/tx.config.ts': CONFIG,
                'apps/web/tx.config.ts': CONFIG,
            })
            return {
                kit: path.join(root, 'kit'),
                web: path.join(root, 'apps/web'),
            }
        }
        const bytes = { app: 'x' }

        test('stays, wherever that project generates its types', async () => {
            for (const generated of [
                'types/tx',
                'node_modules/.tx',
                'node_modules/.cache/tx-web',
                'node_modules/.cache/tools/tx/web',
                'node_modules/generated/tx',
                'node_modules/@acme/types',
            ]) {
                const { kit, web } = projects()
                await publish(kit, configOf(kit, { app: './a.css' }), bytes)
                await publish(web, configOf(web, { app: './w.css' }), bytes, {
                    inputs: [path.join(kit, 'a.css')],
                    generated,
                })
                await publish(kit, configOf(kit, { app: './b.css' }), bytes)
                assert.ok(fs.existsSync(path.join(kit, 'a.css')), generated)
            }
        })

        test('stays, whatever its name; the next build of both without it ends that', async () => {
            const { kit, web } = projects()
            const build = (output: string) =>
                publish(kit, configOf(kit, { app: output }), bytes)
            const read = (files: readonly string[]) =>
                publish(web, configOf(web, { app: './w.css' }), bytes, {
                    inputs: files.map((file) => path.join(kit, file)),
                })
            await build('./a.pcss')
            // A load is a file the build read: it is there.
            fs.writeFileSync(path.join(kit, 'index.ts'), 'export {}\n')
            await read(['a.pcss', 'index.ts'])
            await build('./b.css')
            assert.ok(fs.existsSync(path.join(kit, 'a.pcss')))
            await read([])
            await build('./b.css')
            assert.equal(fs.existsSync(path.join(kit, 'a.pcss')), false)
        })

        test('stays, with every former output, while that project or this one imports a stylesheet only its bundler resolves; an import its module dropped holds until that project builds again', async () => {
            const { kit, web } = projects()
            writeProjectFiles(web, { 'src/site.ts': "import '@theme.css'\n" })
            writeProjectFiles(kit, {
                'src/a.ts': "import '/assets/tokens.css'\n",
            })
            const claim = (from: string, specifier: string) => [
                { from, specifier },
            ]
            const build = (
                output: string,
                unresolved: UnresolvedImport[] = []
            ) =>
                publish(kit, configOf(kit, { app: output }), bytes, {
                    unresolved,
                })
            const serve = (unresolved: UnresolvedImport[]) =>
                publish(
                    web,
                    configOf(web, { app: './w.css' }),
                    { app: null },
                    { unresolved }
                )
            await build('./a.css')
            await serve(claim(path.join(web, 'src/site.ts'), '@theme.css'))
            assert.deepEqual((await build('./b.css')).removed, [])
            writeProjectFiles(web, { 'src/site.ts': 'export {}\n' })
            assert.deepEqual((await build('./b.css')).removed, [])
            await serve([])
            const served = fs.readFileSync(recordFile(web), 'utf8')
            assert.ok(!served.includes('@theme.css'), served)
            const kept = await build(
                './c.css',
                claim(path.join(kit, 'src/a.ts'), '/assets/tokens.css')
            )
            assert.deepEqual(kept.removed, [])
            assert.deepEqual([...(await build('./c.css')).removed].sort(), [
                path.join(kit, 'a.css'),
                path.join(kit, 'b.css'),
            ])
        })

        test('stays for every output still published: a build in another environment forgets no other', async () => {
            const { kit, web } = projects()
            const brand = (output: string, loads: readonly string[]) =>
                publish(
                    web,
                    configOf(web, { app: output }, sha256('one')),
                    bytes,
                    { inputs: loads }
                )
            await publish(kit, configOf(kit, { app: './a.css' }), bytes)
            await brand('./one.css', [path.join(kit, 'a.css')])
            await brand('./two.css', [])
            await publish(kit, configOf(kit, { app: './b.css' }), bytes)
            assert.ok(fs.existsSync(path.join(kit, 'a.css')))
        })

        test('stays for an entry a bundler serves, in every environment of one config text', async () => {
            const { kit, web } = projects()
            const serve = (text: string, loads: readonly string[]) =>
                publish(
                    web,
                    configOf(web, { app: './w.css' }, sha256(text)),
                    { app: null },
                    { inputs: loads }
                )
            const build = (output: string) =>
                publish(kit, configOf(kit, { app: output }), bytes)
            await build('./a.css')
            await serve('one', [path.join(kit, 'a.css')])
            await serve('one', [])
            await build('./b.css')
            assert.ok(fs.existsSync(path.join(kit, 'a.css')))
            assert.equal(fs.existsSync(path.join(web, 'w.css')), false)
            await serve('two', [])
            await build('./b.css')
            assert.equal(fs.existsSync(path.join(kit, 'a.css')), false)
        })

        test('goes with a former output: nothing holds what only a former output loads', async () => {
            const { kit, web } = projects()
            await publish(kit, configOf(kit, { app: './a.css' }), bytes)
            await publish(web, configOf(web, { app: './w.css' }), bytes, {
                inputs: [path.join(kit, 'a.css')],
            })
            await publish(web, configOf(web, { app: './v.css' }), bytes, {
                former: 'keep',
            })
            await publish(kit, configOf(kit, { app: './b.css' }), bytes)
            assert.equal(fs.existsSync(path.join(kit, 'a.css')), false)
        })
    })

    test('a former output the revision itself is built from stays; the next build that is not removes it', async () => {
        const root = repository()
        const renamed = configOf(root, { app: './b.css' })
        const bytes = { app: 'x' }
        await publish(root, configOf(root, { app: './a.css' }), bytes)
        const held = await publish(root, renamed, bytes, {
            inputs: [path.join(root, 'a.css')],
        })
        assert.deepEqual(held.removed, [])
        assert.ok(fs.existsSync(path.join(root, 'a.css')))
        const free = await publish(root, renamed, bytes)
        assert.deepEqual(free.removed, [path.join(root, 'a.css')])
    })

    test('a former output that changed while something needed it is the author’s, and stays', async () => {
        const root = repository()
        const renamed = configOf(root, { app: './b.css' })
        const bytes = { app: 'x' }
        await publish(root, configOf(root, { app: './a.css' }), bytes)
        await publish(root, renamed, bytes, {
            inputs: [path.join(root, 'a.css')],
        })
        fs.writeFileSync(path.join(root, 'a.css'), 'mine')
        await publish(root, renamed, bytes)
        fs.writeFileSync(path.join(root, 'a.css'), 'x')
        const last = await publish(root, renamed, bytes)
        assert.deepEqual(last.removed, [])
        assert.ok(fs.existsSync(path.join(root, 'a.css')))
    })

    test('a publication of some entries removes nothing; the next of every entry does', async () => {
        const root = repository()
        const both = { app: 'x', admin: 'y' }
        await publish(
            root,
            configOf(root, { app: './a.css', admin: './m.css' }),
            both
        )
        const renamed = configOf(root, { app: './b.css', admin: './n.css' })
        const some = await publish(root, renamed, { app: 'x' })
        assert.deepEqual(some.removed, [])
        const all = await publish(root, renamed, both)
        assert.deepEqual([...all.removed].sort(), [
            path.join(root, 'a.css'),
            path.join(root, 'm.css'),
        ])
    })

    test('a publication that keeps the former outputs leaves them to the next', async () => {
        const root = repository()
        await publish(root, configOf(root, { app: './a.css' }), { app: 'x' })
        const renamed = configOf(root, { app: './b.css' })
        const kept = await publish(
            root,
            renamed,
            { app: 'x' },
            { former: 'keep' }
        )
        assert.deepEqual(kept.removed, [])
        const next = await publish(root, renamed, { app: 'x' })
        assert.deepEqual(next.removed, [path.join(root, 'a.css')])
    })

    test('a former output that changes while the commit stages stays', async () => {
        const root = repository()
        await publish(root, configOf(root, { app: './a.css' }), { app: 'x' })
        const config = configOf(root, { app: './b.css' })
        const transaction = new OutputTransaction(root, (phase) => {
            if (phase === 'stage')
                fs.writeFileSync(path.join(root, 'a.css'), 'mine')
        })
        const publication = await publicationOf(root, config, { app: 'y' })
        publication.stage(transaction)
        assert.deepEqual((await transaction.commit()).removed, [])
        assert.deepEqual(fs.readdirSync(root).sort(), [
            '.git',
            '.tx',
            'a.css',
            'b.css',
            'tx.config.ts',
        ])
        assert.equal(fs.readFileSync(path.join(root, 'a.css'), 'utf8'), 'mine')
    })

    test('a commit that fails leaves the former output and the record', async () => {
        const root = repository()
        await publish(root, configOf(root, { app: './a.css' }), { app: 'x' })
        const record = fs.readFileSync(recordFile(root), 'utf8')
        for (const phase of [
            'stage',
            'backup',
            'replace',
            'cleanup',
        ] as const) {
            const transaction = new OutputTransaction(root, (at, file) => {
                // The removal is the last step of every phase but staging.
                if (
                    at === phase &&
                    (phase === 'stage' || file.endsWith('a.css'))
                )
                    throw new Error('injected')
            })
            const publication = await publicationOf(
                root,
                configOf(root, { app: './b.css' }),
                { app: 'x' }
            )
            publication.stage(transaction)
            await assert.rejects(transaction.commit(), /injected/u)
            assert.equal(fs.readFileSync(path.join(root, 'a.css'), 'utf8'), 'x')
            assert.equal(fs.existsSync(path.join(root, 'b.css')), false)
            assert.equal(fs.readFileSync(recordFile(root), 'utf8'), record)
        }
    })
})
