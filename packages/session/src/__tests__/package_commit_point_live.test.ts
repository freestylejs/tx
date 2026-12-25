/**
 * Live tier: a linked package's index is its commit point, on both edges. The session plans the package by its index
 * alone (its shards and sidecars stay revision inputs); a new release whose shards and sidecars are on disk before its
 * index is invisible until the index is replaced, and a revision woken by the index event alone reads one consistent
 * package: the new release's classes and theme value, none of the old one's.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Edge } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'
import {
    consumerProject,
    installedDirectory,
    packageLibrary,
} from './support/linked_packages.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const NAME = '@acme/kit'

/** A library with a token, its root family's value, and one module applying classes. */
const library = (brand: string, padding: string) => ({
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/design.ts': `import { tx } from '@tailwind-x/core'

export const kitTokens = tx.defineTokens({ color: { brand: tx.token() } })
export const kitTheme = tx.createTheme(kitTokens, { color: { brand: ['${brand}', '#0b0d12'] } }, { defaultMode: 'system' })
`,
    'src/button.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: '${padding}', color: 'text-red-500' } })
export const buttonClass = tx.className(styles.base)
`,
})

for (const edge of EDGES)
    describe(`a linked package's index is its commit point, Tailwind ${edge}`, () => {
        test('the index event alone commits one consistent release; shards on disk before it change nothing', async () => {
            const first = await packageLibrary(
                edge,
                library('#a0b4ff', 'p-4'),
                NAME
            )
            const next = await packageLibrary(
                edge,
                library('#00ff00', 'p-8'),
                NAME
            )
            const root = consumerProject(edge, [first], {
                'src/app.ts': `import { buttonClass } from '${NAME}'\nexport const a = buttonClass\n`,
            })
            const session = await Session.start({
                root,
                css: 'served',
                store: 'bypass',
            })
            try {
                await session.commit(await session.build())
                const installed = path.join(root, installedDirectory(first))
                const index = fs.realpathSync(path.join(installed, first.index))
                const [entry] = [...session.current!.entries.values()]
                const packageFiles = entry!.linked.files
                assert.ok(packageFiles.length > 2, 'shards and sidecars read')
                const planned = new Set<string>(session.watchPlan().files)
                assert.deepEqual(
                    packageFiles.filter((file) => planned.has(file)),
                    [index],
                    'the plan names the package by its index alone'
                )
                for (const file of packageFiles)
                    assert.ok(entry!.inputs.has(file), `${file} is an input`)
                const css = () => [...session.current!.entries.values()][0]!.css
                assert.ok(css().includes('.p-4'))
                assert.match(css(), /#a0b4ff/iu)

                // The release's shards and sidecars land first: no planned file changed, so no host wakes.
                const changed: string[] = []
                for (const [file, text] of next.files)
                    if (file !== next.index) {
                        const absolute = path.join(installed, file)
                        if (
                            !fs.existsSync(absolute) ||
                            fs.readFileSync(absolute, 'utf8') !== text
                        ) {
                            fs.mkdirSync(path.dirname(absolute), {
                                recursive: true,
                            })
                            fs.writeFileSync(absolute, text)
                            changed.push(fs.realpathSync(absolute))
                        }
                    }
                assert.ok(changed.length > 0, 'the release changed a shard')
                for (const file of changed)
                    assert.equal(planned.has(file), false, `${file} unplanned`)

                // Then the index: its event alone is the commit.
                const nextIndex = next.files.get(next.index)
                assert.ok(nextIndex)
                fs.writeFileSync(index + '.staged', nextIndex)
                fs.renameSync(index + '.staged', index)
                const revision = await session.apply([
                    { file: index, kind: 'change' },
                ])
                assert.deepEqual(
                    revision.diagnostics.map((item) => item.code),
                    []
                )
                assert.ok(css().includes('.p-8'), "the new release's class")
                assert.ok(!css().includes('.p-4'), "the old release's left")
                assert.match(css(), /#00ff00/iu, "the new release's theme")
                assert.doesNotMatch(css(), /#a0b4ff/iu)
            } finally {
                await session.dispose()
            }
        }, 300_000)
    })

for (const edge of EDGES)
    describe(`a missing index is awaited, Tailwind ${edge}`, () => {
        test('the plan holds the index a failed load waits for; its creation alone commits the package', async () => {
            const kit = await packageLibrary(
                edge,
                library('#a0b4ff', 'p-4'),
                NAME
            )
            // Installed with its package.json (txManifest) but no package yet: a fresh clone, a cleaned dist.
            const root = consumerProject(
                edge,
                [kit],
                {
                    'src/app.ts': `import { buttonClass } from '${NAME}'\nexport const a = buttonClass\n`,
                },
                { files: new Map([[NAME, new Map()]]) }
            )
            const session = await Session.start({
                root,
                css: 'served',
                store: 'bypass',
            })
            try {
                const installed = path.join(root, installedDirectory(kit))
                const index = path.join(installed, kit.index)
                await assert.rejects(session.apply([]), /TX1602/u)
                assert.equal(session.current, null)
                assert.ok(
                    session.watchPlan().files.includes(index as never),
                    'the awaited index is planned'
                )
                for (const [file, text] of kit.files) {
                    fs.mkdirSync(path.dirname(path.join(installed, file)), {
                        recursive: true,
                    })
                    fs.writeFileSync(path.join(installed, file), text)
                }
                const revision = await session.apply([
                    { file: index, kind: 'add' },
                ])
                assert.deepEqual(
                    revision.diagnostics.map((item) => item.code),
                    []
                )
                assert.ok(
                    [...session.current!.entries.values()][0]!.css.includes(
                        '.p-4'
                    )
                )
            } finally {
                await session.dispose()
            }
        }, 300_000)
    })
