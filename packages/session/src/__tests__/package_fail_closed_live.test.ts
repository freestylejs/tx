/**
 * Live tier: a linked package fails closed and selects
 * by reads ("A selection"), on both Tailwind edges. Libraries are packaged with `packageSource()` +
 * `LinkedWriter` (the confluence fixture, `testkit/fixtures/library`, and a plain one) and installed under the app.
 * - The index: not JSON (TX1602); a wrong format or ABI, a digest that does not match, a lexical `../`, an unknown
 *   module id or sidecar kind (TX1601).
 * - A file whose realpath leaves the package's directory through a symlink (TX1602).
 * - A shard class that is no utility of the app's Tailwind, or emits nothing there (TX1602). A key mismatch (TX1605)
 *   is `linked_consumer_live`'s.
 * - Trust is checked before any shard or sidecar is read: a refused package with a missing file is TX1606.
 * - Two packages importing each other terminate and select both (a cycle is not an error).
 * - Each selection row reads exactly its shards; `linked.files` lists every package file read.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { PackageIndex } from '@tailwind-x/model'
import {
    CONFLUENCE_VARIANT,
    type Edge,
    LIBRARY_NAME,
    libraryFiles,
} from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import {
    consumerProject,
    indexOf,
    installedDirectory,
    type Library,
    outcome,
    packageLibrary,
    PLAIN_LIBRARY,
    withFile,
    withIndex,
} from './support/linked_packages.ts'

/** The whole package: every module its index lists. */
const ALL = '*'
const VIEW = [
    'src/brand_view.ts',
    'src/confluence_cases.ts',
    'src/confluence_view.ts',
    'src/design.ts',
]

/** Each selection row on the confluence library: the app's source and the shards the entry reads. */
const ROWS: readonly {
    readonly row: string
    readonly files: Readonly<Record<string, string>>
    readonly shards: readonly string[] | typeof ALL
}[] = [
    {
        row: 'a named import: the modules exports lists for it',
        files: {
            'src/app.ts': `import { badgeClass } from '${LIBRARY_NAME}'\nexport const a = badgeClass\n`,
        },
        shards: ['src/badge.ts'],
    },
    {
        row: 'a named import, with its static dependencies',
        files: {
            'src/app.ts': `import { confluenceProps } from '${LIBRARY_NAME}'\nexport const a = confluenceProps\n`,
        },
        shards: VIEW,
    },
    {
        row: 'export { name } from',
        files: {
            'src/app.ts': `export { badgeClass } from '${LIBRARY_NAME}'\n`,
        },
        shards: ['src/badge.ts'],
    },
    {
        row: 'import type: nothing',
        files: {
            'src/app.ts': `import type { badgeClass } from '${LIBRARY_NAME}'\nexport type A = typeof badgeClass\n`,
        },
        shards: [],
    },
    {
        row: 'a stylesheet side-effect import: nothing',
        files: {
            'src/app.ts': `import '${LIBRARY_NAME}/styles.css'\nexport const a = 1\n`,
        },
        shards: [],
    },
    {
        row: 'a script side-effect import: the whole package',
        files: {
            'src/app.ts': `import '${LIBRARY_NAME}'\nexport const a = 1\n`,
        },
        shards: ALL,
    },
    {
        row: 'a namespace import: the whole package',
        files: {
            'src/app.ts': `import * as lib from '${LIBRARY_NAME}'\nexport const a = lib\n`,
        },
        shards: ALL,
    },
    {
        row: 'export *: the whole package',
        files: { 'src/app.ts': `export * from '${LIBRARY_NAME}'\n` },
        shards: ALL,
    },
    {
        row: 'import(): the whole package',
        files: {
            'src/app.ts': `export const a = () => import('${LIBRARY_NAME}')\n`,
        },
        shards: ALL,
    },
    {
        row: 'require(): the whole package',
        files: {
            'src/app.ts': `declare const require: (id: string) => unknown\nexport const a = require('${LIBRARY_NAME}')\n`,
        },
        shards: ALL,
    },
    {
        row: 'a name exports does not list: the whole package',
        files: {
            'src/app.ts': `import { unknownName } from '${LIBRARY_NAME}'\nexport const a = unknownName\n`,
        },
        shards: ALL,
    },
    {
        row: 'a file TX does not parse that names the package: the whole package',
        files: {
            'src/app.ts': 'export const a = 1\n',
            'src/page.html': `<script type="module">import { badgeClass } from '${LIBRARY_NAME}'</script>\n`,
        },
        shards: ALL,
    },
]

/** The module ids whose shard files `files` lists, sorted. */
function shardsRead(
    root: string,
    library: Library,
    files: readonly string[]
): string[] {
    const directory = fs.realpathSync(
        path.join(root, installedDirectory(library))
    )
    const read = new Set(files)
    return Object.entries(indexOf(library).modules)
        .filter(([, reference]) =>
            read.has(path.join(directory, reference.file))
        )
        .map(([id]) => id)
        .sort()
}

const IMPORTS_BADGE = {
    'src/app.ts': `import { badgeClass } from '${LIBRARY_NAME}'\nexport const a = badgeClass\n`,
}

const filesOf = (library: Library, files: ReadonlyMap<string, string>) =>
    new Map([[library.name, files]])

for (const edge of ['4.0.0', '4.3.5'] as const satisfies readonly Edge[])
    describe(`a linked package fails closed on Tailwind ${edge}`, () => {
        // Packaged in the first test that needs each: the library project is that test's, its files stay in memory.
        let confluence: Promise<Library> | undefined
        const confluenceLibrary = (): Promise<Library> =>
            (confluence ??= packageLibrary(edge, libraryFiles(), LIBRARY_NAME))
        const css = `@import "tailwindcss";\n${CONFLUENCE_VARIANT}\n`
        const failsWith = async (
            code: string,
            files: ReadonlyMap<string, string>,
            pattern: RegExp
        ) => {
            const lib = await confluenceLibrary()
            const run = await outcome(
                consumerProject(edge, [lib], IMPORTS_BADGE, {
                    css,
                    files: filesOf(lib, files),
                })
            )
            assert.deepEqual(run.codes, [code], run.messages)
            assert.match(run.messages, pattern)
            return true
        }

        test('the index: not JSON, a wrong format or ABI, a stale digest', async () => {
            const lib = await confluenceLibrary()
            const files = new Map(lib.files)
            files.set(lib.index, '{ not json')
            assert.ok(
                await failsWith('TX1602', files, /is not a package file/u)
            )
            assert.ok(
                await failsWith(
                    'TX1601',
                    withIndex(lib, (index) => ({ ...index, format: 2 as 1 })),
                    /is invalid/u
                )
            )
            assert.ok(
                await failsWith(
                    'TX1601',
                    withIndex(lib, (index) => ({ ...index, txAbi: 2 as 1 })),
                    /is invalid/u
                )
            )
            const stale = new Map(lib.files)
            const index = indexOf(lib)
            stale.set(
                lib.index,
                JSON.stringify({ ...index, imports: { other: '*' } })
            )
            assert.ok(
                await failsWith(
                    'TX1601',
                    stale,
                    /manifestDigest .* does not match/u
                )
            )
        }, 300_000)

        test('references: a lexical ../, an unknown module id, an unknown sidecar kind', async () => {
            const lib = await confluenceLibrary()
            const move = (change: (index: PackageIndex) => PackageIndex) =>
                withIndex(lib, change)
            assert.ok(
                await failsWith(
                    'TX1601',
                    move((index) => ({
                        ...index,
                        modules: {
                            ...index.modules,
                            'src/badge.ts': {
                                ...index.modules['src/badge.ts']!,
                                file: '../escape.txm',
                            },
                        },
                    })),
                    /names the file \.\.\/escape\.txm/u
                )
            )
            assert.ok(
                await failsWith(
                    'TX1601',
                    move((index) => ({
                        ...index,
                        modules: {
                            ...index.modules,
                            'src/badge.ts': {
                                ...index.modules['src/badge.ts']!,
                                dependencies: ['src/missing.ts'],
                            },
                        },
                    })),
                    /depends on src\/missing\.ts, which it does not list/u
                )
            )
            assert.ok(
                await failsWith(
                    'TX1601',
                    move((index) => ({
                        ...index,
                        exports: {
                            ...index.exports,
                            badgeClass: {
                                ...index.exports.badgeClass!,
                                modules: ['src/missing.ts'],
                            },
                        },
                    })),
                    /names module src\/missing\.ts/u
                )
            )
            const [id, sidecar] = Object.entries(indexOf(lib).sidecars).find(
                ([, reference]) => reference.kind === 'themes'
            )!
            assert.ok(
                await failsWith(
                    'TX1601',
                    move((index) => ({
                        ...index,
                        sidecars: {
                            ...index.sidecars,
                            [id]: { ...sidecar, kind: 'styles' as 'themes' },
                        },
                    })),
                    /is invalid/u
                )
            )
        }, 300_000)

        test('a file whose realpath leaves the package through a symlink is TX1602', async () => {
            const lib = await confluenceLibrary()
            const root = consumerProject(edge, [lib], IMPORTS_BADGE, { css })
            const shard = path.join(
                root,
                installedDirectory(lib),
                indexOf(lib).modules['src/badge.ts']!.file
            )
            // The same bytes, outside the package: only containment can refuse it.
            const outside = path.join(root, 'outside.txm')
            fs.renameSync(shard, outside)
            fs.symlinkSync(outside, shard)
            const run = await outcome(root)
            assert.deepEqual(run.codes, ['TX1602'], run.messages)
            assert.match(run.messages, /outside its directory/u)
        }, 180_000)

        test('a shard class that is no utility here, or emits nothing here, is TX1602', async () => {
            const lib = await confluenceLibrary()
            const reference = indexOf(lib).modules['src/badge.ts']!
            assert.ok(
                await failsWith(
                    'TX1602',
                    withFile(lib, reference.file, (shard) => {
                        const module = shard.module as { candidates: string[] }
                        return {
                            ...shard,
                            module: {
                                ...module,
                                candidates: [...module.candidates, 'mt-nope'],
                            },
                        }
                    }),
                    /"mt-nope" of @acme\/confluence@1\.0\.0 \(src\/badge\.ts\) is not a utility of your Tailwind/u
                )
            )
            // The library's custom variant, absent from the app's CSS: its class compiles to nothing, in each shard
            // that carries it.
            const run = await outcome(
                consumerProject(edge, [lib], {
                    'src/app.ts': `import * as lib from '${LIBRARY_NAME}'\nexport const a = lib\n`,
                })
            )
            assert.ok(run.codes.length > 0, run.messages)
            assert.deepEqual([...new Set(run.codes)], ['TX1602'], run.messages)
            assert.match(
                run.messages,
                /"theme-x:underline" of @acme\/confluence@1\.0\.0 \(src\/confluence_cases\.ts\) is not a utility/u
            )
        }, 300_000)

        test('trust is checked before any shard or sidecar is read: a refused package with a missing file is TX1606', async () => {
            const lib = await confluenceLibrary()
            const index = indexOf(lib)
            for (const missing of [
                index.modules['src/badge.ts']!.file,
                index.sidecars.metadata!.file,
            ]) {
                const files = new Map(lib.files)
                files.delete(missing)
                const allowed = await outcome(
                    consumerProject(edge, [lib], IMPORTS_BADGE, {
                        css,
                        files: filesOf(lib, files),
                    })
                )
                assert.deepEqual(allowed.codes, ['TX1602'], missing)
                const refused = await outcome(
                    consumerProject(edge, [lib], IMPORTS_BADGE, {
                        css,
                        files: filesOf(lib, files),
                        allow: [],
                    })
                )
                assert.deepEqual(refused.codes, ['TX1606'], missing)
            }
        }, 300_000)

        test('two packages importing each other terminate and select both', async () => {
            const [a, b] = await Promise.all([
                packageLibrary(edge, PLAIN_LIBRARY, '@acme/a'),
                packageLibrary(edge, PLAIN_LIBRARY, '@acme/b'),
            ])
            const importing = (linked: Library, other: string) =>
                withIndex(linked, (index) => ({
                    ...index,
                    exports: {
                        ...index.exports,
                        buttonClass: {
                            ...index.exports.buttonClass!,
                            imports: { [other]: ['buttonClass'] },
                        },
                    },
                    imports: { [other]: ['buttonClass'] },
                }))
            const root = consumerProject(
                edge,
                [a, b],
                {
                    'src/app.ts': `import { buttonClass } from '@acme/a'\nexport const app = buttonClass\n`,
                },
                {
                    files: new Map([
                        ['@acme/a', importing(a, '@acme/b')],
                        ['@acme/b', importing(b, '@acme/a')],
                    ]),
                }
            )
            const run = await outcome(root)
            assert.deepEqual(run.codes, [], run.messages)
            assert.deepEqual(shardsRead(root, a, run.files), ['src/button.ts'])
            assert.deepEqual(shardsRead(root, b, run.files), ['src/button.ts'])
            assert.match(run.css, /\.p-4 \{/u)
        }, 300_000)

        test('each selection row reads exactly its shards; linked.files lists every package file read', async () => {
            const lib = await confluenceLibrary()
            const index = indexOf(lib)
            // Every row is checked before the test fails, so one wrong row does not hide another.
            const failures: string[] = []
            for (const { row, files, shards: expected } of ROWS) {
                const shards =
                    expected === ALL
                        ? Object.keys(index.modules).sort()
                        : expected
                const root = consumerProject(edge, [lib], files, {
                    css,
                    include: './src/**/*.{ts,html}',
                })
                const run = await outcome(root)
                const directory = fs.realpathSync(
                    path.join(root, installedDirectory(lib))
                )
                const actual = {
                    codes: run.codes,
                    shards: shardsRead(root, lib, run.files),
                    // The index and every sidecar are read whatever is selected.
                    files: [...run.files].sort(),
                }
                const wanted = {
                    codes: shards.length === 0 ? ['TX1610'] : [],
                    shards,
                    files: [
                        path.join(directory, lib.index),
                        ...Object.values(index.sidecars).map((sidecar) =>
                            path.join(directory, sidecar.file)
                        ),
                        // A module the index lists no shard for is named as such, so the row fails.
                        ...shards.map((id) =>
                            path.join(
                                directory,
                                index.modules[id]?.file ??
                                    `(no shard for ${id})`
                            )
                        ),
                    ].sort(),
                }
                if (JSON.stringify(actual) !== JSON.stringify(wanted))
                    failures.push(
                        `${row}: read ${JSON.stringify(actual.shards)} ${JSON.stringify(actual.codes)}, expected ${JSON.stringify(wanted.shards)} ${JSON.stringify(wanted.codes)} ${run.messages}`
                    )
            }
            assert.deepEqual(failures, [])
        }, 600_000)
    })
