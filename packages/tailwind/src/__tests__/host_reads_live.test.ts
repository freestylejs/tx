// Live tier: the user-code host records exactly what plugins execute and read, reloads by respawning when
// a recorded read changes, and contains a hanging or crashing plugin. After one edit
// of a normal user input, a warm host answers as a fresh host does, with exactly one respawn where one is due.
// The mandatory cases of architecture §6 and the retained lifecycle are in host_lifecycle_live.test.ts.
import { readFileSync } from 'node:fs'
import { sha256 } from '@tailwind-x/model'
import { afterEach, describe, expect, test } from 'vitest'
import {
    HostDeadlineError,
    HostExitError,
    HostRequestError,
} from '../host/errors.ts'
import type { Edge } from './edges.ts'
import { FixtureProject, freshAnswer, hostFor } from './fixture_project.ts'
import { classesOf, evidenceOf, OpenHosts, PLUGINS } from './open_hosts.ts'

const hosts = new OpenHosts()
afterEach(() => hosts.dispose())
const open = (
    edge: Edge | null,
    files: Record<string, string>,
    deadlines?: Parameters<typeof hostFor>[1]
) => hosts.open(edge, files, deadlines)

// Live: each case spawns hosts that load Tailwind; on a loaded machine one evidence pass takes ~1 s.
describe('read set', { timeout: 90_000 }, () => {
    test('lists exactly what plugins executed and read: scope manifests, readFileSync and FileHandle reads', async () => {
        const { project, host } = open('4.0.0', PLUGINS)
        const loaded = await host.loadState(project.root, project.entry())
        const user = loaded.result.readSet.entries.filter(
            (entry) => entry.scope === 'user' && entry.kind !== 'env'
        )
        expect(
            user
                .filter((entry) => !entry.path.startsWith('/'))
                .map(
                    (entry) =>
                        `${entry.kind} ${entry.path}${entry.digest === null ? ' (absent)' : ''}`
                )
        ).toEqual([
            'file plugins/handle.json',
            'file plugins/tokens.json',
            // Which file each relative import chose (its name, where it leads).
            'link plugins/esm.mjs',
            'link plugins/handle.mjs',
            'link plugins/helper.mjs',
            'link plugins/json.cjs',
            'link plugins/typed.ts',
            'manifest package.json (absent)',
            'manifest plugins/package.json (absent)',
            'module plugins/esm.mjs',
            'module plugins/handle.mjs',
            'module plugins/helper.mjs',
            'module plugins/json.cjs',
            'module plugins/typed.ts',
            'stylesheet entry.css',
        ])
        // Above the root: the absent scope manifests Node consults up to /, and probes of Tailwind's stylesheet
        // resolution. Nothing else.
        for (const entry of user.filter((item) => item.path.startsWith('/')))
            expect(
                entry.kind === 'exists' ||
                    (entry.kind === 'manifest' && entry.digest === null)
            ).toBe(true)
        for (const file of ['plugins/handle.json', 'plugins/tokens.json'])
            expect(user.find((entry) => entry.path === file)?.digest).toBe(
                sha256(readFileSync(project.path(file)))
            )
        const tailwind = loaded.result.readSet.entries.filter(
            (entry) => entry.scope === 'tailwind'
        )
        expect(
            tailwind.some(
                (entry) =>
                    entry.kind === 'module' &&
                    entry.path.endsWith('/dist/lib.mjs')
            )
        ).toBe(true)
        expect(
            tailwind.some(
                (entry) =>
                    entry.kind === 'stylesheet' &&
                    entry.path.endsWith('/index.css')
            )
        ).toBe(true)
        expect(
            loaded.result.readSet.entries.every(
                (entry) =>
                    entry.digest !== null ||
                    ['env', 'manifest', 'exists'].includes(entry.kind)
            )
        ).toBe(true)
        const { classes } = await evidenceOf(host, project)
        for (const name of ['esm-box', 'typed-box', 'json-brand', 'file-red'])
            expect(classes.has(name)).toBe(true)
        expect(host.spawns).toBe(1)
    })

    test('editing the JSON or the plugin respawns the host and changes the evidence digest', async () => {
        const { project, host } = open('4.0.0', PLUGINS)
        const first = await evidenceOf(host, project)
        const again = await evidenceOf(host, project)
        expect(again.digest).toBe(first.digest)
        expect(host.spawns).toBe(1)

        project.write(
            'plugins/tokens.json',
            '{ "brand": "blue", "accent": "pink" }\n'
        )
        const json = await evidenceOf(host, project)
        expect(host.spawns).toBe(2)
        expect(json.digest).not.toBe(first.digest)
        expect(json.classes.has('json-accent')).toBe(true)

        project.write(
            'plugins/typed.ts',
            PLUGINS['plugins/typed.ts'].replace(
                'size: number = 3',
                'size: number = 5'
            )
        )
        const typed = await evidenceOf(host, project)
        expect(host.spawns).toBe(3)
        expect(typed.digest).not.toBe(json.digest)
    })

    test('a while(true) plugin hits the deadline and is killed, and the session stays responsive', async () => {
        const { project, host } = open(
            '4.0.0',
            {
                'entry.css': '@import "tailwindcss";\n@plugin "./loop.mjs";\n',
                'loop.mjs': 'while (true) {}\nexport default {}\n',
            },
            { loadState: 3000 }
        )
        let last = performance.now()
        let worstGap = 0
        const ticker = setInterval(() => {
            const now = performance.now()
            worstGap = Math.max(worstGap, now - last)
            last = now
        }, 10)
        const started = performance.now()
        const error = await host
            .loadState(project.root, project.entry())
            .catch((e: unknown) => e)
        const elapsed = performance.now() - started
        clearInterval(ticker)
        expect(error).toBeInstanceOf(HostDeadlineError)
        expect(error).toMatchObject({ code: 'TX1406', request: 'loadState' })
        expect(elapsed).toBeGreaterThanOrEqual(2900)
        expect(elapsed).toBeLessThan(6000)
        expect(worstGap).toBeLessThan(500)
        expect(host.pid).toBeUndefined()

        project.write('loop.mjs', 'export default { handler() {} }\n')
        await host.loadState(project.root, project.entry())
        expect(host.spawns).toBe(2)
    })

    test('a plugin that exits the process fails with its exit, and the next load recovers', async () => {
        const { project, host } = open('4.0.0', {
            'entry.css': '@import "tailwindcss";\n@plugin "./crash.mjs";\n',
            'crash.mjs': "console.error('plugin gives up')\nprocess.exit(3)\n",
        })
        const error = await host
            .loadState(project.root, project.entry())
            .catch((e: unknown) => e)
        expect(error).toBeInstanceOf(HostExitError)
        expect(error).toMatchObject({ code: 'TX1406', exitCode: 3 })
        expect((error as HostExitError).output).toContain('plugin gives up')
        project.write('crash.mjs', 'export default { handler() {} }\n')
        await host.loadState(project.root, project.entry())
        expect(host.spawns).toBe(2)
    })

    test('Tailwind missing from the project root is TX1402, also with NODE_PATH pointing at an install', async () => {
        const { project, host } = open('4.0.0', {
            'entry.css': '@import "tailwindcss";\n',
        })
        const withTailwind = project.root
        const bare = FixtureProject.create(null, {
            'entry.css': '@import "tailwindcss";\n',
        })
        const bareHost = hostFor(bare)
        const saved = process.env.NODE_PATH
        process.env.NODE_PATH = `${withTailwind}/node_modules`
        hosts.defer(() => bareHost.dispose())
        hosts.defer(() => bare.dispose())
        hosts.defer(() => {
            if (saved === undefined) delete process.env.NODE_PATH
            else process.env.NODE_PATH = saved
        })
        const error = await bareHost
            .loadState(bare.root, bare.entry())
            .catch((e: unknown) => e)
        expect(error).toBeInstanceOf(HostRequestError)
        expect(error).toMatchObject({
            code: 'TX1402',
            failure: { reason: 'tailwind-missing' },
        })
        await expect(
            host.loadState(project.root, project.entry())
        ).resolves.toBeDefined()
    })
})

const CJS_PLUGIN =
    "module.exports = { handler({ addUtilities }) { addUtilities({ '.scope-box': { color: 'red' } }) } }\n"
const configOf = async (
    host: Parameters<Parameters<typeof freshAnswer>[1]>[0],
    project: FixtureProject
) => (await host.config(project.root, project.path('tx.config.ts'))).result.data

describe(
    'config modules reload through the same read-set lifecycle',
    { timeout: 120_000 },
    () => {
        test('config first: red/blue/red edits respawn once each, agree with a fresh host, and unchanged reuses the child', async () => {
            const { project, host } = open('4.3.5', {
                'tx.config.ts': "export default { brand: 'red' }\n",
            })
            expect(await configOf(host, project)).toEqual({ brand: 'red' })
            expect(await configOf(host, project)).toEqual({ brand: 'red' })
            expect(host.spawns).toBe(1)
            for (const [brand, spawns] of [
                ['blue', 2],
                ['red', 3],
            ] as const) {
                project.write(
                    'tx.config.ts',
                    `export default { brand: '${brand}' }\n`
                )
                const warm = await configOf(host, project)
                expect(warm).toEqual({ brand })
                expect(warm).toEqual(
                    await freshAnswer(project, (other) =>
                        configOf(other, project)
                    )
                )
                expect(host.spawns).toBe(spawns)
            }
        })

        test('state first, then config: an edit of the config or of its imported helper reloads', async () => {
            const { project, host } = open('4.3.5', {
                'entry.css': '@import "tailwindcss";\n',
                'tx.config.ts':
                    "import { brand } from './brand.ts'\nexport default { brand }\n",
                'brand.ts': "export const brand: string = 'red'\n",
            })
            await host.loadState(project.root, project.entry())
            expect(await configOf(host, project)).toEqual({ brand: 'red' })
            project.write('brand.ts', "export const brand: string = 'blue'\n")
            expect(await configOf(host, project)).toEqual({ brand: 'blue' })
            expect(host.spawns).toBe(2)
            project.write('tx.config.ts', "export default { brand: 'green' }\n")
            const warm = await configOf(host, project)
            expect(warm).toEqual({ brand: 'green' })
            expect(warm).toEqual(
                await freshAnswer(project, (other) => configOf(other, project))
            )
            expect(host.spawns).toBe(3)
            await host.loadState(project.root, project.entry())
            expect(host.spawns).toBe(3)
        })

        test('a failed config is corrected without a manual restart', async () => {
            const { project, host } = open('4.3.5', {
                'tx.config.ts': "export default { brand: 'red' \n",
            })
            const error = await host
                .config(project.root, project.path('tx.config.ts'))
                .catch((e: unknown) => e)
            expect(error).toMatchObject({
                code: 'TX0001',
                failure: { reason: 'config-failed' },
            })
            project.write('tx.config.ts', "export default { brand: 'red' }\n")
            const warm = await configOf(host, project)
            expect(warm).toEqual({ brand: 'red' })
            expect(warm).toEqual(
                await freshAnswer(project, (other) => configOf(other, project))
            )
            expect(host.spawns).toBe(2)
        })
    }
)

describe(
    'the package scope that decides a module format is recorded',
    { timeout: 120_000 },
    () => {
        test('commonjs → module → commonjs on a relative .js plugin agrees with a fresh host each time', async () => {
            const { project, host } = open('4.3.5', {
                'entry.css': '@import "tailwindcss";\n@plugin "./plugin.js";\n',
                'package.json': '{ "type": "commonjs" }\n',
                'plugin.js': CJS_PLUGIN,
            })
            expect(await classesOf(host, project, 'scope-')).toEqual([
                'scope-box',
            ])
            const { readSet } = (
                await host.loadState(project.root, project.entry())
            ).result
            expect(readSet.entries).toContainEqual({
                kind: 'manifest',
                path: 'package.json',
                digest: sha256(readFileSync(project.path('package.json'))),
                scope: 'user',
                selected: 'package.json',
            })
            const steps = [
                ['{ "type": "module" }\n', 'module-failed', 2],
                ['{ "type": "commonjs" }\n', ['scope-box'], 3],
            ] as const
            for (const [manifest, expected, spawns] of steps) {
                project.write('package.json', manifest)
                const warm = await classesOf(host, project, 'scope-')
                expect(warm).toEqual(expected)
                expect(warm).toEqual(
                    await freshAnswer(project, (other) =>
                        classesOf(other, project, 'scope-')
                    )
                )
                expect(host.spawns).toBe(spawns)
            }
        })

        test('a package.json created in a scope recorded absent reloads the plugin', async () => {
            const { project, host } = open('4.3.5', {
                'entry.css': '@import "tailwindcss";\n@plugin "./plugin.js";\n',
                'plugin.js': CJS_PLUGIN,
            })
            expect(await classesOf(host, project, 'scope-')).toEqual([
                'scope-box',
            ])
            project.write('package.json', '{ "type": "module" }\n')
            const warm = await classesOf(host, project, 'scope-')
            expect(warm).toBe('module-failed')
            expect(warm).toEqual(
                await freshAnswer(project, (other) =>
                    classesOf(other, project, 'scope-')
                )
            )
            expect(host.spawns).toBe(2)
        })
    }
)

describe(
    'FileHandle reads, listings and probes are recorded',
    { timeout: 120_000 },
    () => {
        test('a JSON read through a FileHandle: recorded, reused unchanged, reloaded on edit, restored on undo', async () => {
            const { project, host } = open('4.3.5', PLUGINS)
            const first = await evidenceOf(host, project)
            const { readSet } = (
                await host.loadState(project.root, project.entry())
            ).result
            expect(readSet.entries).toContainEqual({
                kind: 'file',
                path: 'plugins/handle.json',
                digest: sha256(
                    readFileSync(project.path('plugins/handle.json'))
                ),
                scope: 'user',
                selected: 'plugins/handle.json',
            })
            expect((await evidenceOf(host, project)).digest).toBe(first.digest)
            expect(host.spawns).toBe(1)
            project.write('plugins/handle.json', '{ "color": "blue" }\n')
            const warm = await classesOf(host, project, 'file-')
            expect(warm).toEqual(['file-blue'])
            expect(warm).toEqual(
                await freshAnswer(project, (other) =>
                    classesOf(other, project, 'file-')
                )
            )
            expect(host.spawns).toBe(2)
            project.write('plugins/handle.json', PLUGINS['plugins/handle.json'])
            const undone = await evidenceOf(host, project)
            expect(undone.digest).toBe(first.digest)
            expect(undone.classes.has('file-red')).toBe(true)
            expect(host.spawns).toBe(3)
        })

        test('a directory a plugin lists, and a path it probes, reload it when they change', async () => {
            const { project, host } = open('4.3.5', {
                'entry.css':
                    '@import "tailwindcss";\n@plugin "./plugin.mjs";\n',
                'icons/home.svg': '<svg/>\n',
                'plugin.mjs':
                    "import fs from 'node:fs'\nconst icons = fs.readdirSync(new URL('./icons/', import.meta.url)).map((file) => file.replace('.svg', ''))\nconst extra = fs.existsSync(new URL('./extra.flag', import.meta.url)) ? ['extra'] : []\nexport default { handler({ addUtilities }) { addUtilities(Object.fromEntries([...icons, ...extra].map((name) => [`.icon-${name}`, { color: 'red' }]))) } }\n",
            })
            expect(await classesOf(host, project, 'icon-')).toEqual([
                'icon-home',
            ])
            const steps = [
                ['icons/user.svg', ['icon-home', 'icon-user'], 2],
                ['extra.flag', ['icon-extra', 'icon-home', 'icon-user'], 3],
            ] as const
            for (const [file, expected, spawns] of steps) {
                project.write(file, '')
                const warm = await classesOf(host, project, 'icon-')
                expect(warm).toEqual(expected)
                expect(warm).toEqual(
                    await freshAnswer(project, (other) =>
                        classesOf(other, project, 'icon-')
                    )
                )
                expect(host.spawns).toBe(spawns)
            }
        })
    }
)
