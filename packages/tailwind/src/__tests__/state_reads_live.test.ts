// Live tier: a state's own reads (`loadState`'s `stateReads`) are the same whatever the process read before it: a
// config evaluated first, another entry's state, a reload answered from Node's module cache, or a fresh host. The
// process's read set keeps everything, for the respawn check. An overlaid stylesheet (a proposal's, a CSS override)
// is the state's read only, so the host never respawns over it.
import { sha256 } from '@tailwind-x/model'
import type { ReadSet } from '@tailwind-x/model'
import { afterEach, describe, expect, test } from 'vitest'
import { hostFor } from './fixture_project.ts'
import { OpenHosts, PLUGINS } from './open_hosts.ts'

const hosts = new OpenHosts()
afterEach(() => hosts.dispose())

const FILES = {
    ...PLUGINS,
    'other.css': '@import "tailwindcss";\n@plugin "./plugins/other.mjs";\n',
    'plugins/other.mjs':
        "import { color } from './helper.mjs'\nexport default { handler({ addUtilities }) { addUtilities({ '.other-box': { color } }) } }\n",
    'tx.config.mjs': 'export default { entries: {} }\n',
}

/** The user-scope reads inside the project, as `<kind> <path>`. */
const own = (reads: ReadSet) =>
    reads.entries
        .filter(
            (entry) =>
                entry.scope === 'user' &&
                entry.kind !== 'env' &&
                !entry.path.startsWith('/')
        )
        .map((entry) => `${entry.kind} ${entry.path}`)

describe('state reads', { timeout: 120_000 }, () => {
    test.each(['4.0.0', '4.3.5'] as const)(
        'cached shared helpers keep their import-time file reads on %s',
        async (edge) => {
            const { project, host } = hosts.open(edge, {
                'entry.css':
                    '@import "tailwindcss";\n@plugin "./plugins/a.mjs";\n',
                'other.css':
                    '@import "tailwindcss";\n@plugin "./plugins/b.mjs";\n',
                'tx.config.mjs':
                    "import { color } from './plugins/shared.mjs'\nexport default { color }\n",
                'plugins/a.mjs':
                    "import { color } from './shared.mjs'\nimport { readPrivate } from './io.mjs'\nimport { read } from './minified.mjs'\nawait readPrivate(new URL('./a.txt', import.meta.url))\nread(new URL('./a.min.txt', import.meta.url))\nexport default { handler({ addUtilities }) { addUtilities({ '.a-box': { color } }) } }\n",
                'plugins/b.mjs':
                    "import { color } from './shared.mjs'\nimport { readPrivate } from './io.mjs'\nimport { read } from './minified.mjs'\nawait readPrivate(new URL('./b.txt', import.meta.url))\nread(new URL('./b.min.txt', import.meta.url))\nexport default { handler({ addUtilities }) { addUtilities({ '.b-box': { color } }) } }\n",
                // A bundled helper on one line: its unnamed function starts on line 1, after the module's own top level.
                'plugins/minified.mjs':
                    "import f from'node:fs';export const read=[u=>f.readFileSync(u,'utf8')][0];\n",
                'plugins/a.min.txt': 'a minified\n',
                'plugins/b.min.txt': 'b minified\n',
                'plugins/io.mjs': `import fs from 'node:fs'
const ready = Promise.resolve()
export async function readPrivate(file) {
    await Promise.resolve()
    fs.readFileSync(file, 'utf8')
    await new Promise(resolve => setTimeout(() => {
        fs.readFileSync(new URL(file.href + '.callback'), 'utf8')
        resolve()
    }, 0))
    await ready.then(() => fs.readFileSync(new URL(file.href + '.promise'), 'utf8'))
}
`,
                'plugins/shared.mjs': `import fs from 'node:fs'
import './shared.cjs'
export const color = fs.readFileSync(new URL('./color.txt', import.meta.url), 'utf8').trim()
async function initialize() {
    await Promise.resolve()
    await fs.promises.readFile(new URL('./async.txt', import.meta.url), 'utf8')
}
await initialize()
await new Promise((resolve, reject) => fs.readFile(new URL('./callback.txt', import.meta.url), 'utf8', error => error ? reject(error) : resolve()))
const handle = await fs.promises.open(new URL('./handle.txt', import.meta.url))
await handle.readFile('utf8')
await handle.close()
fs.readdirSync(new URL('./list', import.meta.url))
fs.existsSync(new URL('./optional.txt', import.meta.url))
void process.env.TX_CJ_SHARED
`,
                'plugins/shared.cjs':
                    "const fs = require('node:fs')\nfs.readFileSync(require('node:path').join(__dirname, 'cjs.txt'), 'utf8')\n",
                'plugins/color.txt': 'red\n',
                'plugins/async.txt': 'async\n',
                'plugins/callback.txt': 'callback\n',
                'plugins/handle.txt': 'handle\n',
                'plugins/cjs.txt': 'cjs\n',
                'plugins/list/one.txt': 'listed\n',
                'plugins/a.txt': 'a\n',
                'plugins/b.txt': 'b\n',
                'plugins/a.txt.callback': 'a callback\n',
                'plugins/b.txt.callback': 'b callback\n',
                'plugins/a.txt.promise': 'a promise\n',
                'plugins/b.txt.promise': 'b promise\n',
            })
            await host.config(project.root, project.path('tx.config.mjs'))
            const first = (await host.loadState(project.root, project.entry()))
                .result
            const second = (
                await host.loadState(project.root, project.entry('other.css'))
            ).result
            const fresh = hostFor(project)
            hosts.defer(() => fresh.dispose())
            const alone = (
                await fresh.loadState(project.root, project.entry('other.css'))
            ).result
            for (const reads of [first.stateReads, second.stateReads]) {
                for (const read of [
                    'file plugins/color.txt',
                    'file plugins/async.txt',
                    'file plugins/callback.txt',
                    'file plugins/handle.txt',
                    'file plugins/cjs.txt',
                    'directory plugins/list',
                    'exists plugins/optional.txt',
                ])
                    expect(own(reads)).toContain(read)
                expect(
                    reads.entries.some(
                        (entry) =>
                            entry.kind === 'env' &&
                            entry.path === 'TX_CJ_SHARED'
                    )
                ).toBe(true)
                expect(own(reads)).not.toContain('module tx.config.mjs')
            }
            expect(own(first.stateReads)).toContain('file plugins/a.txt')
            expect(own(first.stateReads)).not.toContain('file plugins/b.txt')
            expect(own(first.stateReads)).toContain(
                'file plugins/a.txt.callback'
            )
            expect(own(first.stateReads)).not.toContain(
                'file plugins/b.txt.callback'
            )
            expect(own(first.stateReads)).toContain(
                'file plugins/a.txt.promise'
            )
            expect(own(first.stateReads)).not.toContain(
                'file plugins/b.txt.promise'
            )
            expect(own(first.stateReads)).toContain('file plugins/a.min.txt')
            expect(own(first.stateReads)).not.toContain(
                'file plugins/b.min.txt'
            )
            expect(own(second.stateReads)).toContain('file plugins/b.min.txt')
            expect(own(second.stateReads)).not.toContain(
                'file plugins/a.min.txt'
            )
            expect(own(second.stateReads)).toContain('file plugins/b.txt')
            expect(own(second.stateReads)).not.toContain('file plugins/a.txt')
            expect(own(second.stateReads)).toContain(
                'file plugins/b.txt.callback'
            )
            expect(own(second.stateReads)).not.toContain(
                'file plugins/a.txt.callback'
            )
            expect(own(second.stateReads)).toContain(
                'file plugins/b.txt.promise'
            )
            expect(own(second.stateReads)).not.toContain(
                'file plugins/a.txt.promise'
            )
            expect(second.stateReads).toEqual(alone.stateReads)
            project.write('plugins/color.txt', 'blue\n')
            await host.loadState(project.root, project.entry('other.css'))
            expect((await host.build(['b-box'])).result.css).toMatch(
                /color: blue/u
            )
        }
    )

    test('a state reads the same whatever the process read before it', async () => {
        const { project, host } = hosts.open('4.3.5', FILES)
        await host.config(project.root, project.path('tx.config.mjs'))
        const first = (await host.loadState(project.root, project.entry()))
            .result
        const other = (
            await host.loadState(project.root, project.entry('other.css'))
        ).result
        const again = (await host.loadState(project.root, project.entry()))
            .result
        const fresh = hostFor(project)
        hosts.defer(() => fresh.dispose())
        const alone = (await fresh.loadState(project.root, project.entry()))
            .result

        expect(again.stateReads).toEqual(first.stateReads)
        expect(alone.stateReads).toEqual(first.stateReads)
        expect(own(first.readSet)).toContain('module tx.config.mjs')
        expect(own(first.stateReads)).not.toContain('module tx.config.mjs')
        // Top-level reads of a plugin's first import stay its own on a cached reload.
        for (const read of [
            'file plugins/tokens.json',
            'file plugins/handle.json',
            'module plugins/helper.mjs',
        ])
            expect(own(again.stateReads)).toContain(read)
        // Another entry's state holds its own stylesheet and plugin, and the helper it shares, never the first's.
        expect(own(other.stateReads)).toEqual(
            expect.arrayContaining([
                'stylesheet other.css',
                'module plugins/other.mjs',
                'module plugins/helper.mjs',
            ])
        )
        for (const read of [
            'stylesheet entry.css',
            'module plugins/esm.mjs',
            'file plugins/tokens.json',
        ])
            expect(own(other.stateReads)).not.toContain(read)
        expect(own(other.readSet)).toContain('stylesheet entry.css')
    })

    test('an overlaid stylesheet is the state read only: the host does not respawn over it', async () => {
        const { project, host } = hosts.open('4.3.5', {
            'entry.css': '@import "tailwindcss";\n',
        })
        const text =
            '@import "tailwindcss";\n.proposal-marker { color: red; }\n'
        const loaded = (
            await host.loadState(project.root, { ...project.entry(), text })
        ).result
        expect(
            loaded.stateReads.entries.find(
                (entry) => entry.path === 'entry.css'
            )?.digest
        ).toBe(sha256(text))
        expect(
            loaded.readSet.entries.some((entry) => entry.path === 'entry.css')
        ).toBe(false)
        // Still loaded: a respawned host would answer not-loaded.
        expect((await host.build(['flex'])).result.css).toMatch(
            /\.proposal-marker/u
        )
    })
})
