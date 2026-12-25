/**
 * Live tier: a TX app that links a package on both Tailwind edges. A real library is
 * packaged with `LinkedWriter` and installed under the app's `node_modules`. The app's CSS compiles exactly the
 * selected shards' classes; a namespace import takes the whole package; a package no source imports is TX1610; trust,
 * authentication, key verification, the prefix and `adapter-only` fail closed.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { describe, test } from 'vitest'
import {
    PackageFiles,
    type PackageIndex,
    type PackageModuleShard,
    TxError,
} from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { LinkedWriter } from '../packages/linked_writer.ts'
import { Session } from '../session.ts'

const LIBRARY = {
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/button.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-4', color: 'text-red-500' } })
export const buttonClass = tx.className(styles.base)
`,
    'src/card.ts': `export const card = 'rounded-lg'
export const lazy = () => import('./lazy')
`,
    'src/lazy.ts': `export const lazyClass = 'underline'\n`,
}

interface Library {
    readonly index: string
    readonly files: ReadonlyMap<string, string>
}

async function packageLibrary(edge: Edge): Promise<Library> {
    const session = await Session.start({
        root: edgeProject(edge, LIBRARY),
        css: 'served',
    })
    try {
        await session.commit(await session.build())
        const [entryId] = [...session.current!.entries.keys()]
        const source = await session.packageSource(entryId!, {
            name: '@acme/ui',
            version: '1.0.0',
        })
        const linked = new LinkedWriter().write(source)
        return { index: linked.index, files: linked.files }
    } finally {
        await session.dispose()
    }
}

function consumer(
    edge: Edge,
    library: Library,
    app: string,
    options: {
        allow?: boolean
        trust?: string
        css?: string
        files?: Map<string, string>
    } = {}
): string {
    const installed: Record<string, string> = {
        'node_modules/@acme/ui/package.json': JSON.stringify({
            name: '@acme/ui',
            version: '1.0.0',
            main: 'index.js',
            txManifest: `dist/tx/${library.index}`,
        }),
        'node_modules/@acme/ui/index.js': `export const buttonClass = 'p-4 text-red-500'\nexport const card = 'rounded-lg'\n`,
    }
    for (const [file, text] of options.files ?? library.files)
        installed[`node_modules/@acme/ui/dist/tx/${file}`] = text
    return edgeProject(edge, {
        ...installed,
        'tx.config.ts': `export default {
    entries: {
        app: {
            css: './src/styles.css',
            include: ['./src/**/*.ts'],
            output: './dist/app.css',
        },
    },
    packages: ['@acme/ui'],
    ${options.trust !== undefined ? `trust: ${options.trust},` : options.allow === false ? '' : "trust: { packageAllowlist: ['@acme/ui'] },"}
}
`,
        'src/styles.css': options.css ?? '@import "tailwindcss";\n',
        'src/app.ts': app,
    })
}

async function build(root: string) {
    const session = await Session.start({ root, css: 'served' })
    try {
        const revision = await session.build()
        const [entry] = [...revision.entries.values()]
        return { revision, css: entry!.css, inputs: entry!.inputs }
    } finally {
        await session.dispose()
    }
}

const codes = (diagnostics: readonly { readonly code: string }[]) =>
    diagnostics.map((item) => item.code)

/** The library's files with one shard replaced by `change(shard)`, every digest recomputed (a package built elsewhere). */
function reshard(
    library: Library,
    moduleId: string,
    change: (shard: PackageModuleShard) => PackageModuleShard
) {
    const files = new Map(library.files)
    const index = JSON.parse(files.get(library.index)!) as PackageIndex
    const reference = index.modules[moduleId]!
    const shard = change(
        JSON.parse(files.get(reference.file)!) as PackageModuleShard
    )
    files.set(reference.file, PackageFiles.text(shard))
    const {
        manifestDigest: _digest,
        signature: _signature,
        ...body
    } = {
        ...index,
        modules: {
            ...index.modules,
            [moduleId]: { ...reference, digest: PackageFiles.digest(shard) },
        },
    }
    files.set(
        library.index,
        PackageFiles.text({
            ...body,
            manifestDigest: PackageFiles.digest(body),
        })
    )
    return files
}

for (const edge of ['4.0.0', '4.3.5'] as const satisfies readonly Edge[])
    describe(`a linked package in a TX app on Tailwind ${edge}`, () => {
        // Packaged in the first test that needs it: the library project is that test's, its files stay in memory.
        let packaged: Promise<Library> | undefined
        const libraryOf = (): Promise<Library> =>
            (packaged ??= packageLibrary(edge))

        test('a named import compiles its shards only; the package files are revision inputs', async () => {
            const library = await libraryOf()
            const root = consumer(
                edge,
                library,
                `import { buttonClass } from '@acme/ui'\nexport const app = buttonClass\n`
            )
            const { revision, css, inputs } = await build(root)
            assert.deepEqual(codes(revision.diagnostics), [])
            assert.match(css, /\.p-4 \{/u)
            assert.match(css, /\.text-red-500 \{/u)
            assert.doesNotMatch(css, /\.rounded-lg|\.underline/u)
            const indexFile = path.join(
                root,
                'node_modules/@acme/ui/dist/tx',
                library.index
            )
            assert.ok(
                [...inputs].some((file) =>
                    file.endsWith(path.join('dist/tx', library.index))
                ),
                indexFile
            )
        }, 180_000)

        test('a namespace import takes the whole package, its lazy module included', async () => {
            const library = await libraryOf()
            const { revision, css } = await build(
                consumer(
                    edge,
                    library,
                    `import * as ui from '@acme/ui'\nexport const app = ui\n`
                )
            )
            assert.deepEqual(codes(revision.diagnostics), [])
            assert.match(css, /\.rounded-lg \{/u)
            assert.match(css, /\.underline \{/u)
        }, 180_000)

        test('a package no source imports ships nothing and informs (TX1610)', async () => {
            const library = await libraryOf()
            const { revision, css } = await build(
                consumer(edge, library, `export const app = 'flex'\n`)
            )
            assert.deepEqual(codes(revision.diagnostics), ['TX1610'])
            assert.doesNotMatch(css, /\.p-4/u)
        }, 180_000)

        test('trust and authentication fail closed: TX1606 without the allowlist, TX1601 for a changed shard', async () => {
            const library = await libraryOf()
            const app = `import { buttonClass } from '@acme/ui'\nexport const app = buttonClass\n`
            await assert.rejects(
                build(consumer(edge, library, app, { allow: false })),
                (error: unknown) =>
                    error instanceof TxError &&
                    error.diagnostic.code === 'TX1606'
            )
            const index = JSON.parse(
                library.files.get(library.index)!
            ) as PackageIndex
            const shardFile = index.modules['src/button.ts']!.file
            const tampered = new Map(library.files)
            tampered.set(
                shardFile,
                library.files.get(shardFile)!.replace('"p-4"', '"p-8"')
            )
            await assert.rejects(
                build(consumer(edge, library, app, { files: tampered })),
                (error: unknown) =>
                    error instanceof TxError &&
                    error.diagnostic.code === 'TX1601'
            )
        }, 180_000)

        test('a class whose key does not hold here is TX1605; a prefix mismatch is TX1602', async () => {
            const library = await libraryOf()
            const app = `import { buttonClass } from '@acme/ui'\nexport const app = buttonClass\n`
            const moved = reshard(library, 'src/button.ts', (shard) => ({
                ...shard,
                module: {
                    ...shard.module,
                    assignments: shard.module.assignments.map(
                        ([key, candidate]) =>
                            key === 'padding'
                                ? ['margin', candidate]
                                : [key, candidate]
                    ),
                },
            }))
            const keyed = await build(
                consumer(edge, library, app, { files: moved })
            )
            assert.deepEqual(codes(keyed.revision.diagnostics), ['TX1605'])
            const prefixed = await build(
                consumer(edge, library, app, {
                    css: '@import "tailwindcss" prefix(tw);\n',
                })
            )
            assert.deepEqual(codes(prefixed.revision.diagnostics), ['TX1602'])
        }, 180_000)

        test("adapter-only admits Tailwind's own utilities without an allowlist; a utility the project declares is TX1606", async () => {
            const library = await libraryOf()
            const app = `import { buttonClass } from '@acme/ui'\nexport const app = buttonClass\n`
            const trust = "{ packages: 'adapter-only' }"
            const plain = await build(consumer(edge, library, app, { trust }))
            assert.deepEqual(codes(plain.revision.diagnostics), [])
            assert.match(plain.css, /\.p-4 \{/u)
            const declared = await build(
                consumer(edge, library, app, {
                    trust,
                    css: '@import "tailwindcss";\n@utility p-4 {\n  padding: 2rem;\n}\n',
                })
            )
            const refused = declared.revision.diagnostics.filter(
                (item) => item.code === 'TX1606'
            )
            assert.deepEqual(
                refused.map((item) => item.candidate),
                ['p-4']
            )
        }, 180_000)
    })
