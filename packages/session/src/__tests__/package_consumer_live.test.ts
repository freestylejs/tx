/**
 * Live tier: a linked package in its consumer, on both Tailwind edges.
 * - The consumer's utilities for the package's classes are exactly a build in which the app writes the library's
 *   sources itself (the confluence fixture), compared as the `@layer utilities` rule set.
 * - A package edit (a shard's bytes, its index re-digested) is an I1 kind: `apply` of the change equals a fresh build,
 *   byte for byte.
 * - In Chromium, an app style passed to a package component (`xstyle`) replaces the package's style per key: the
 *   residuals of both run with the real runtime, under the consumer's CSS.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
    ChromiumWitness,
    CONFLUENCE_VARIANT,
    type Edge,
    edgeProject,
    LIBRARY_NAME,
    libraryFiles,
    linkPackage,
    tempProject,
} from '@tailwind-x/testkit'
import { afterAll, beforeAll, describe, test } from 'vitest'
import { Session } from '../session.ts'
import {
    consumerProject,
    indexOf,
    installedDirectory,
    type Library,
    outcome,
    packageLibrary,
    withFile,
} from './support/linked_packages.ts'

const RUNTIME = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../runtime'
)

const CSS = `@import "tailwindcss";\n${CONFLUENCE_VARIANT}\n`

/** A library whose component takes an app style: `pick(xstyle)` merges it over its own. Plain JavaScript in `.ts`. */
const PICKER = {
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/card.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-6', color: 'text-slate-700', backgroundColor: 'bg-sky-100' } })
export const pick = (xstyle) => tx.className(styles.base, xstyle)
`,
}

/** The `@layer utilities` block of a stylesheet. */
function utilities(css: string): string {
    const start = css.indexOf('@layer utilities {')
    assert.notEqual(start, -1, 'a utilities layer')
    let depth = 0
    for (let at = css.indexOf('{', start); at < css.length; at += 1) {
        if (css[at] === '{') depth += 1
        else if (css[at] === '}' && --depth === 0)
            return css.slice(start, at + 1)
    }
    throw new Error('an unterminated utilities layer')
}

let witness: ChromiumWitness

beforeAll(async () => {
    witness = await ChromiumWitness.launch()
})
afterAll(async () => {
    await witness?.close()
})

for (const edge of ['4.0.0', '4.3.5'] as const satisfies readonly Edge[])
    describe(`a linked package in its consumer on Tailwind ${edge}`, () => {
        let confluence: Promise<Library> | undefined
        const confluenceLibrary = (): Promise<Library> =>
            (confluence ??= packageLibrary(edge, libraryFiles(), LIBRARY_NAME))

        test("the consumer's utilities for the package's classes equal the app writing the library itself", async () => {
            const lib = await confluenceLibrary()
            const linked = await outcome(
                consumerProject(
                    edge,
                    [lib],
                    {
                        'src/app.ts': `import * as lib from '${LIBRARY_NAME}'\nexport const a = lib\n`,
                    },
                    { css: CSS }
                )
            )
            assert.deepEqual(linked.codes, [], linked.messages)
            const sources = Object.fromEntries(
                Object.entries(libraryFiles()).filter(
                    ([file]) => file.endsWith('.ts') && file.startsWith('src/')
                )
            )
            const written = await outcome(
                edgeProject(edge, {
                    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
                    'src/styles.css': CSS,
                    ...sources,
                })
            )
            assert.deepEqual(written.codes, [], written.messages)
            assert.match(utilities(written.css), /\.theme-x\\:underline/u)
            assert.equal(utilities(linked.css), utilities(written.css))
        }, 300_000)

        test('a package edit (shard bytes) is an I1 kind: apply equals a fresh build, byte for byte', async () => {
            const lib = await confluenceLibrary()
            const root = consumerProject(
                edge,
                [lib],
                {
                    'src/app.ts': `import { badgeClass } from '${LIBRARY_NAME}'\nexport const a = badgeClass\n`,
                },
                { css: CSS }
            )
            const shardFile = indexOf(lib).modules['src/badge.ts']!.file
            const edited = withFile(lib, shardFile, (shard) => {
                const module = shard.module as { candidates: string[] }
                return {
                    ...shard,
                    module: {
                        ...module,
                        candidates: [...module.candidates, 'underline'].sort(),
                    },
                }
            })
            const session = await Session.start({
                root,
                css: 'served',
                store: 'bypass',
            })
            let applied: string
            try {
                await session.commit(await session.build())
                assert.doesNotMatch(session.css(), /\.underline \{/u)
                const directory = path.join(root, installedDirectory(lib))
                for (const file of [shardFile, lib.index])
                    fs.writeFileSync(
                        path.join(directory, file),
                        edited.get(file)!
                    )
                await session.apply(
                    [shardFile, lib.index].map((file) => ({
                        file: fs.realpathSync(path.join(directory, file)),
                        kind: 'change' as const,
                    }))
                )
                applied = session.css()
            } finally {
                await session.dispose()
            }
            assert.match(applied, /\.underline \{/u)
            assert.equal(applied, (await outcome(root)).css)
        }, 300_000)

        test("in Chromium, an app xstyle replaces the package's style per key", async () => {
            const picker = await packageLibrary(edge, PICKER, '@acme/picker')
            const root = consumerProject(edge, [picker], {
                'src/app.ts': `import { tx } from '@tailwind-x/core'
import { pick } from '@acme/picker'

const roomy = tx.style({ padding: 'p-10' })
export const merged = pick(roomy)
export const plain = pick()
`,
            })
            const session = await Session.start({
                root,
                css: 'served',
                store: 'bypass',
            })
            let css: string
            let app: string
            try {
                const revision = await session.build()
                assert.deepEqual(
                    revision.diagnostics.map((item) => item.code),
                    []
                )
                await session.commit(revision)
                css = session.css()
                const file = path.join(root, 'src/app.ts')
                app = session.transform(
                    file,
                    fs.readFileSync(file, 'utf8')
                )!.code
            } finally {
                await session.dispose()
            }
            // The library's own residual, run as its package's code; the app's residual imports it by name.
            const producer = edgeProject(edge, PICKER)
            const library = await Session.start({
                root: producer,
                css: 'served',
                store: 'bypass',
            })
            let card: string
            try {
                await library.commit(await library.build())
                const file = path.join(producer, 'src/card.ts')
                card = library.transform(
                    file,
                    fs.readFileSync(file, 'utf8')
                )!.code
            } finally {
                await library.dispose()
            }
            const run = tempProject({
                'app.mjs': app,
                'node_modules/@acme/picker/package.json': JSON.stringify({
                    name: '@acme/picker',
                    type: 'module',
                    main: 'card.mjs',
                }),
                'node_modules/@acme/picker/card.mjs': card,
            })
            linkPackage(run, '@tailwind-x/runtime', RUNTIME)
            const { merged, plain } = (await import(
                pathToFileURL(path.join(run, 'app.mjs')).href
            )) as { merged: string; plain: string }
            assert.equal(merged.split(' ').includes('p-6'), false, merged)
            const styles = await witness.computed(
                css,
                [
                    { id: 'merged', className: merged },
                    { id: 'plain', className: plain },
                ],
                ['padding-top', 'color', 'background-color']
            )
            assert.equal(styles.merged!['padding-top'], '40px')
            assert.equal(styles.plain!['padding-top'], '24px')
            // The keys the app style does not name keep the package's values.
            assert.equal(styles.merged!.color, styles.plain!.color)
            assert.equal(
                styles.merged!['background-color'],
                styles.plain!['background-color']
            )
            assert.notEqual(
                styles.plain!['background-color'],
                'rgba(0, 0, 0, 0)'
            )
        }, 300_000)
    })
