// Live tier: the mandatory cases of architecture §6,
// tx.config.ts evaluation, and the bounded retained lifecycle through a real child.
import { afterEach, describe, expect, test } from 'vitest'
import { defaultChildEntry } from '../child_entry.ts'
import { ChildTailwindHost } from '../host/child_host.ts'
import {
    HostDeadlineError,
    HostDisposedError,
    HostRequestError,
} from '../host/errors.ts'
import {
    type HostClock,
    type HostProcess,
    type HostSpawner,
    NodeHostSpawner,
    systemClock,
} from '../host/process.ts'
import type { Edge } from './edges.ts'
import { FixtureProject } from './fixture_project.ts'
import { evidenceOf, OpenHosts, PLUGINS } from './open_hosts.ts'

const hosts = new OpenHosts()
afterEach(() => hosts.dispose())
const open = (edge: Edge | null, files: Record<string, string>) =>
    hosts.open(edge, files)

describe('the mandatory cases of architecture §6', { timeout: 90_000 }, () => {
    test('helper red/blue/red: each edit reloads, and red gives red evidence again', async () => {
        const { project, host } = open('4.0.0', PLUGINS)
        const red = await evidenceOf(host, project)
        project.write('plugins/helper.mjs', "export const color = 'blue'\n")
        const blue = await evidenceOf(host, project)
        project.write('plugins/helper.mjs', "export const color = 'red'\n")
        const redAgain = await evidenceOf(host, project)
        expect(blue.digest).not.toBe(red.digest)
        expect(redAgain.digest).toBe(red.digest)
        expect(host.spawns).toBe(3)
    })

    test('helper deletion fails the load with TX1402; recovery loads the same evidence', async () => {
        const { project, host } = open('4.0.0', PLUGINS)
        const before = await evidenceOf(host, project)
        project.remove('plugins/helper.mjs')
        const error = await host
            .loadState(project.root, project.entry())
            .catch((e: unknown) => e)
        expect(error).toBeInstanceOf(HostRequestError)
        expect(error).toMatchObject({
            code: 'TX1402',
            failure: { reason: 'module-failed' },
        })
        project.write('plugins/helper.mjs', PLUGINS['plugins/helper.mjs'])
        const after = await evidenceOf(host, project)
        expect(after.digest).toBe(before.digest)
    })

    test('nested ESM, CJS and JSON imports are all recorded', async () => {
        const { project, host } = open('4.0.0', {
            'entry.css':
                '@import "tailwindcss";\n@plugin "./nested/plugin.mjs";\n',
            'nested/plugin.mjs':
                "import data from './data.json' with { type: 'json' }\nimport cjs from './legacy.cjs'\nexport default { handler({ addUtilities }) { addUtilities({ '.nested-box': { color: data.color, width: cjs.width } }) } }\n",
            'nested/data.json': '{ "color": "green" }\n',
            'nested/legacy.cjs':
                "module.exports = { width: require('./width.json').width }\n",
            'nested/width.json': '{ "width": "1px" }\n',
        })
        const loaded = await host.loadState(project.root, project.entry())
        const modules = loaded.result.readSet.entries
            .filter(
                (entry) => entry.scope === 'user' && entry.kind === 'module'
            )
            .map((entry) => entry.path)
        expect(modules).toEqual([
            'nested/data.json',
            'nested/legacy.cjs',
            'nested/plugin.mjs',
            'nested/width.json',
        ])
    })

    test('a package-manifest resolution change (exports retarget) reloads the new target', async () => {
        const pkg = 'node_modules/tx-fixture-plugin'
        const { project, host } = open('4.0.0', {
            'entry.css':
                '@import "tailwindcss";\n@plugin "tx-fixture-plugin";\n',
            [`${pkg}/package.json`]:
                '{ "name": "tx-fixture-plugin", "type": "module", "exports": "./a.mjs" }\n',
            [`${pkg}/a.mjs`]:
                "export default { handler({ addUtilities }) { addUtilities({ '.pkg-a': { color: 'red' } }) } }\n",
            [`${pkg}/b.mjs`]:
                "export default { handler({ addUtilities }) { addUtilities({ '.pkg-b': { color: 'red' } }) } }\n",
        })
        const a = await evidenceOf(host, project)
        expect(a.classes.has('pkg-a')).toBe(true)
        project.write(
            `${pkg}/package.json`,
            '{ "name": "tx-fixture-plugin", "type": "module", "exports": "./b.mjs" }\n'
        )
        const b = await evidenceOf(host, project)
        expect(host.spawns).toBe(2)
        expect(b.classes.has('pkg-b')).toBe(true)
        expect(b.classes.has('pkg-a')).toBe(false)
    })

    test('replacing the Tailwind install reloads in-session (no restart)', async () => {
        const { project, host } = open('4.0.0', {
            'entry.css': '@import "tailwindcss";\n',
        })
        const before = await host.loadState(project.root, project.entry())
        expect(before.result.version).toBe('4.0.0')
        project.linkTailwind('4.3.5')
        const after = await host.loadState(project.root, project.entry())
        expect(after.result.version).toBe('4.3.5')
        expect(host.spawns).toBe(2)
    })

    test('two roots with two Tailwind installs run in two independent hosts', async () => {
        const one = open('4.0.0', {
            'entry.css': '@import "tailwindcss";\n',
        })
        const two = open('4.3.5', {
            'entry.css': '@import "tailwindcss";\n',
        })
        const [a, b] = await Promise.all([
            one.host.loadState(one.project.root, one.project.entry()),
            two.host.loadState(two.project.root, two.project.entry()),
        ])
        expect([a.result.version, b.result.version]).toEqual(['4.0.0', '4.3.5'])
        expect(a.result.readSet.digest).not.toBe(b.result.readSet.digest)
    })
})

describe('tx.config.ts', { timeout: 30_000 }, () => {
    test('evaluates through type stripping to data, recording its modules', async () => {
        const { project, host } = open('4.0.0', {
            'tx.config.ts':
                "import { brand } from './tokens.ts'\ninterface Config {\n    entries: { id: string; css: string }[]\n    brand: string\n}\nconst config: Config = { entries: [{ id: 'app', css: './entry.css' }], brand }\nexport default config\n",
            'tokens.ts': "export const brand: string = 'red'\n",
        })
        const reply = await host.config(
            project.root,
            project.path('tx.config.ts')
        )
        expect(reply.result.data).toEqual({
            entries: [{ id: 'app', css: './entry.css' }],
            brand: 'red',
        })
        const modules = reply.result.readSet.entries
            .filter((entry) => entry.kind === 'module')
            .map((entry) => entry.path)
        expect(modules).toEqual(['tokens.ts', 'tx.config.ts'])
    })

    test('a value that is not data is TX0001 naming its path', async () => {
        const { project, host } = open('4.0.0', {
            'tx.config.ts':
                'export default { entries: [{ include: () => true }] }\n',
        })
        const error = await host
            .config(project.root, project.path('tx.config.ts'))
            .catch((e: unknown) => e)
        expect(error).toBeInstanceOf(HostRequestError)
        expect(error).toMatchObject({
            code: 'TX0001',
            failure: { reason: 'config-not-serializable' },
        })
        expect((error as Error).message).toContain(
            '$.entries[0].include (function)'
        )
    })
})

/** Real children, each with a promise of its exit: what the host owns is what has not exited. */
class TrackedSpawner implements HostSpawner {
    readonly children: {
        pid: number | undefined
        exited: Promise<void>
        alive: boolean
    }[] = []
    readonly #spawner: NodeHostSpawner

    constructor(cwd: string) {
        this.#spawner = new NodeHostSpawner(defaultChildEntry(), cwd)
    }

    spawn(): HostProcess {
        const process = this.#spawner.spawn()
        const child = {
            pid: process.pid,
            alive: true,
            exited: Promise.resolve(),
        }
        child.exited = new Promise((resolve) =>
            process.onExit(() => {
                child.alive = false
                resolve()
            })
        )
        this.children.push(child)
        return process
    }

    /** Waits for every child but the current one to exit; returns how many are alive. */
    async settle(current: number | undefined): Promise<number> {
        await Promise.all(
            this.children
                .filter((child) => child.pid !== current)
                .map((child) => child.exited)
        )
        return this.children.filter((child) => child.alive).length
    }
}

/** The system clock, counting deadline timers: one is armed per request and released when the request settles. */
class CountingClock implements HostClock {
    armed = 0

    now(): number {
        return systemClock.now()
    }

    schedule(ms: number, callback: () => void): () => void {
        this.armed += 1
        let live = true
        const release = () => {
            if (live) this.armed -= 1
            live = false
        }
        const cancel = systemClock.schedule(ms, () => {
            release()
            callback()
        })
        return () => {
            release()
            cancel()
        }
    }
}

describe(
    'the retained lifecycle is bounded by its owners',
    { timeout: 180_000 },
    () => {
        test('loads, builds, plugin edits, failures, a deadline, reset and dispose leave only the current child and no request', async () => {
            const project = FixtureProject.create('4.3.5', {
                'entry.css':
                    '@import "tailwindcss";\n@plugin "./plugin.mjs";\n',
                'plugin.mjs':
                    "export default { handler({ addUtilities }) { addUtilities({ '.life-0': { color: 'red' } }) } }\n",
            })
            hosts.defer(() => project.dispose())
            const spawner = new TrackedSpawner(project.root)
            const clock = new CountingClock()
            const host = new ChildTailwindHost({
                spawner,
                clock,
                deadlines: { loadState: 5_000 },
            })
            hosts.defer(() => host.dispose())
            /** Exactly one child alive (the host's), every retired one exited, no request owned. */
            const owned = async (spawns: number) => {
                expect(host.spawns).toBe(spawns)
                expect(spawner.children).toHaveLength(spawns)
                expect(await spawner.settle(host.pid)).toBe(1)
                expect(spawner.children.at(-1)?.pid).toBe(host.pid)
                expect(clock.armed).toBe(0)
            }
            const plugin = (index: number) =>
                `export default { handler({ addUtilities }) { addUtilities({ '.life-${index}': { color: 'red' } }) } }\n`

            // Repeated loads and builds keep one child.
            for (let round = 0; round < 3; round += 1) {
                await host.loadState(project.root, project.entry())
                expect(
                    (await host.build(['life-0', `p-${round}`])).result.css
                ).toContain('.life-0')
            }
            await owned(1)

            // Each plugin edit retires the child for a fresh one.
            for (let index = 1; index <= 3; index += 1) {
                project.write('plugin.mjs', plugin(index))
                await host.loadState(project.root, project.entry())
                expect(
                    (await host.build([`life-${index}`])).result.css
                ).toContain(`.life-${index}`)
                await owned(1 + index)
            }

            // A failing load retires its child; the failed request is released.
            project.write('plugin.mjs', 'export default {\n')
            await expect(
                host.loadState(project.root, project.entry())
            ).rejects.toBeInstanceOf(HostRequestError)
            expect(host.pid).toBeUndefined()
            await spawner.settle(undefined)
            expect(spawner.children.every((child) => !child.alive)).toBe(true)
            expect(clock.armed).toBe(0)

            // A plugin that never returns hits its deadline; that child is killed too.
            project.write('plugin.mjs', 'while (true) {}\n')
            await expect(
                host.loadState(project.root, project.entry())
            ).rejects.toBeInstanceOf(HostDeadlineError)
            await spawner.settle(undefined)
            expect(spawner.children.every((child) => !child.alive)).toBe(true)
            expect(clock.armed).toBe(0)

            // Recovery, then reset drops the retained compiler on the same child.
            project.write('plugin.mjs', plugin(9))
            await host.loadState(project.root, project.entry())
            expect((await host.build(['life-9', 'm-1'])).result.css).toContain(
                '.m-1'
            )
            await host.reset()
            const fresh = (await host.build(['life-9'])).result.css
            expect(fresh).toContain('.life-9')
            expect(fresh).not.toContain('.m-1')
            await owned(7)

            // Dispose ends the last child; nothing is owned and nothing more is accepted.
            await host.dispose()
            expect(host.pid).toBeUndefined()
            await spawner.settle(undefined)
            expect(spawner.children.every((child) => !child.alive)).toBe(true)
            expect(clock.armed).toBe(0)
            await expect(host.build([])).rejects.toBeInstanceOf(
                HostDisposedError
            )
        })
    }
)
