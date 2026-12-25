/**
 * Live tier: linked package themes in a TX app (library reference B–D) on both Tailwind edges. A real
 * library with Token Contracts and Theme Families (a root and a non-root one) is packaged with `packageSource()` and
 * `LinkedWriter` and installed under the app's `node_modules`. The consumer's CSS carries the package tokens: through
 * `tx.packageTokens()`, under an adopted producer root with its default mode, or re-themed by the app; collisions are
 * TX1607 and two roots TX1608; `.tx/` types list `PackageTokens` and type-check; a stored build equals the fresh one; a
 * themes sidecar that fails authentication is TX1706; and a package no source imports (TX1610) still applies its themes.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'
import { type PackageIndex, TxError } from '@tailwind-x/model'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { LinkedWriter } from '../packages/linked_writer.ts'
import { Session } from '../session.ts'
import type { StoreMode } from '../store/knowledge_store.ts'

const FACADE = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../core/src/index.ts'
)

const PRODUCER_CONFIG = `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`

/** `@acme/ui`: a root family in dark mode, a non-root family of a second contract, and a component using its token. */
const UI = {
    'tx.config.ts': PRODUCER_CONFIG,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/tokens.ts': `import { tx } from '@tailwind-x/core'

export const uiTokens = tx.defineTokens({ color: { brand: tx.token(), brandSoft: tx.token() } })
export const accentTokens = tx.defineTokens({ color: { accent: tx.token() } })
`,
    'src/theme.ts': `import { tx } from '@tailwind-x/core'
import { accentTokens, uiTokens } from './tokens.ts'

export const uiTheme = tx.createTheme(uiTokens, { color: { brand: ['#ff0000', '#770000'], brandSoft: '#ffeeee' } }, { defaultMode: 'dark' })
export const accentTheme = tx.createTheme(accentTokens, { color: { accent: '#00ff00' } }, { root: false })
`,
    'src/button.ts': `import { tx } from '@tailwind-x/core'
import { uiTokens } from './tokens.ts'

const styles = tx.create({ base: { backgroundColor: uiTokens.color.brand } })
export const buttonClass = tx.className(styles.base)
`,
}

/** `@acme/kit`: a second library offering a root of its own. */
const KIT = {
    'tx.config.ts': PRODUCER_CONFIG,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/kit.ts': `import { tx } from '@tailwind-x/core'

export const kitTokens = tx.defineTokens({ color: { kit: tx.token() } })
export const kitTheme = tx.createTheme(kitTokens, { color: { kit: '#0000ff' } })
export const kitClass = 'flex'
`,
}

interface Library {
    readonly name: string
    readonly index: string
    readonly files: ReadonlyMap<string, string>
    readonly main: string
}

async function packageLibrary(
    edge: Edge,
    name: string,
    sources: Readonly<Record<string, string>>,
    main: string
): Promise<Library> {
    const session = await Session.start({
        root: edgeProject(edge, sources),
        css: 'served',
        store: 'bypass',
    })
    try {
        await session.commit(await session.build())
        const [entryId] = [...session.current!.entries.keys()]
        const source = await session.packageSource(entryId!, {
            name,
            version: '1.0.0',
        })
        const linked = new LinkedWriter().write(source)
        return { name, index: linked.index, files: linked.files, main }
    } finally {
        await session.dispose()
    }
}

/** An app linking `libraries`, each installed under `node_modules` (its files replaceable by `files`). */
function consumer(
    edge: Edge,
    libraries: readonly Library[],
    app: string,
    files: ReadonlyMap<string, string> | null = null
): string {
    const installed: Record<string, string> = {}
    for (const library of libraries) {
        const base = `node_modules/${library.name}`
        installed[`${base}/package.json`] = JSON.stringify({
            name: library.name,
            version: '1.0.0',
            main: 'index.js',
            txManifest: `dist/tx/${library.index}`,
        })
        installed[`${base}/index.js`] = library.main
        for (const [file, text] of files ?? library.files)
            installed[`${base}/dist/tx/${file}`] = text
    }
    const names = JSON.stringify(libraries.map((library) => library.name))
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
    packages: ${names},
    trust: { packageAllowlist: ${names} },
}
`,
        'src/styles.css': '@import "tailwindcss";\n',
        'src/app.ts': app,
    })
}

interface Outcome {
    readonly codes: readonly string[]
    readonly messages: string
    readonly css: string
}

/** A build of `root`: its diagnostics' codes and its CSS, or the codes of the build's rejection (no CSS). */
async function outcome(root: string): Promise<Outcome> {
    const session = await Session.start({
        root,
        css: 'served',
        store: 'bypass',
    })
    try {
        const revision = await session.build()
        const [entry] = [...revision.entries.values()]
        return {
            codes: revision.diagnostics.map((item) => item.code),
            messages: revision.diagnostics
                .map((item) => item.message)
                .join('\n'),
            css: entry!.css,
        }
    } catch (error) {
        if (!(error instanceof TxError)) throw error
        return {
            codes: error.diagnostics.map((item) => item.code),
            messages: error.diagnostics.map((item) => item.message).join('\n'),
            css: '',
        }
    } finally {
        await session.dispose()
    }
}

/** A committed build of `root` with `store`, and the `.tx/` types it renders: its CSS and every generated file. */
async function committed(root: string, store: StoreMode) {
    const session = await Session.start({ root, css: 'served', store })
    try {
        const revision = await session.build()
        await session.commit(revision)
        await session.renderTypes()
        return { css: session.css(), types: generated(root) }
    } finally {
        await session.dispose()
    }
}

/** Every file under `.tx/`, by project-relative path. */
function generated(root: string): Map<string, string> {
    const out = new Map<string, string>()
    const directory = path.join(root, '.tx')
    for (const file of fs.readdirSync(directory, { recursive: true })) {
        const full = path.join(directory, String(file))
        if (fs.statSync(full).isFile())
            out.set(
                path.relative(root, full).split(path.sep).join('/'),
                fs.readFileSync(full, 'utf8')
            )
    }
    return out
}

/** TypeScript's diagnostics for `cases` in `root`, with `.tx/env.d.ts` and the facade sources (as `types_live`). */
function typeCheck(root: string, cases: Record<string, string>): string[] {
    for (const [file, text] of Object.entries(cases))
        fs.writeFileSync(path.join(root, file), text)
    const program = ts.createProgram(
        [
            ...Object.keys(cases).map((file) => path.join(root, file)),
            path.join(root, '.tx/env.d.ts'),
        ],
        {
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.ESNext,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            allowImportingTsExtensions: true,
            types: [],
            paths: {
                '@tailwind-x/core': [FACADE],
                '@tailwind-x/core/internal': [
                    path.join(path.dirname(FACADE), 'internal.ts'),
                ],
            },
        }
    )
    return ts.getPreEmitDiagnostics(program).map((diagnostic) => {
        const text = ts.flattenDiagnosticMessageText(
            diagnostic.messageText,
            '\n'
        )
        if (!diagnostic.file || diagnostic.start === undefined) return text
        const { line } = diagnostic.file.getLineAndCharacterOfPosition(
            diagnostic.start
        )
        return `${path.relative(root, diagnostic.file.fileName)}:${line + 1}: ${text}`
    })
}

const IMPORTS_UI = `import { tx } from '@tailwind-x/core'
import { buttonClass } from '@acme/ui'

export const button = buttonClass
`

/** A backing variable's value rule in the consumer's CSS (its scope is the consumer entry's). */
const backing = (name: string, value: string) =>
    new RegExp(`--tx-[\\w-]+-color-${name}: ${value};`, 'u')

for (const edge of ['4.0.0', '4.3.5'] as const satisfies readonly Edge[])
    describe(`linked package themes in a TX app on Tailwind ${edge}`, () => {
        // Packaged in the first test that needs each: the library project is that test's, its files stay in memory.
        let ui: Promise<Library> | undefined
        let kit: Promise<Library> | undefined
        const uiLibrary = (): Promise<Library> =>
            (ui ??= packageLibrary(
                edge,
                '@acme/ui',
                UI,
                `export const buttonClass = 'bg-brand'\n`
            ))
        const kitLibrary = (): Promise<Library> =>
            (kit ??= packageLibrary(
                edge,
                '@acme/kit',
                KIT,
                `export const kitClass = 'flex'\n`
            ))

        test('tx.packageTokens() resolves in a consumer style, and the tokenless app adopts the producer root and mode', async () => {
            const library = await uiLibrary()
            const { codes, css } = await outcome(
                consumer(
                    edge,
                    [library],
                    `${IMPORTS_UI}const tokens = tx.packageTokens('@acme/ui', 'uiTokens')
export const hero = tx.style({ color: tokens.color.brandSoft })
`
                )
            )
            assert.deepEqual(codes, [])
            // (a) The token's class reads its backing variable (the projection's bridge is `@theme inline`).
            assert.match(
                css,
                /\.text-brand-soft \{\s*color: var\(--tx-[\w-]+-color-brand-soft\);/u
            )
            // (b) The adopted root: its default mode on :root, both modes' values, and the non-root family's value.
            assert.match(
                css,
                /:root, \[data-tx-mode="dark"\] \{[^}]*color-scheme: dark;/u
            )
            assert.match(css, backing('brand', '#770000'))
            assert.match(css, backing('brand', '#ff0000'))
            assert.match(css, backing('accent', '#00ff00'))
            // The library's own component class compiles in the app.
            assert.match(css, /\.bg-brand \{/u)
        }, 240_000)

        test('a local token named like a package token is TX1607; two packages offering a root are TX1608', async () => {
            const library = await uiLibrary()
            const clash = await outcome(
                consumer(
                    edge,
                    [library],
                    `${IMPORTS_UI}export const tokens = tx.defineTokens({ color: { brand: tx.token() } })
export const theme = tx.createTheme(tokens, { color: { brand: '#123456' } })
`
                )
            )
            assert.ok(clash.codes.includes('TX1607'), clash.codes.join())
            assert.match(clash.messages, /--color-brand is declared by/u)
            const roots = await outcome(
                consumer(
                    edge,
                    [library, await kitLibrary()],
                    `${IMPORTS_UI}import { kitClass } from '@acme/kit'\nexport const kit = kitClass\n`
                )
            )
            assert.ok(roots.codes.includes('TX1608'), roots.codes.join())
            assert.match(roots.messages, /@acme\/kit, @acme\/ui/u)
        }, 360_000)

        test("createTheme(tx.packageTokens(...), values) replaces the package's family and owns the root", async () => {
            const library = await uiLibrary()
            const { codes, css } = await outcome(
                consumer(
                    edge,
                    [library],
                    `${IMPORTS_UI}export const mine = tx.createTheme(tx.packageTokens('@acme/ui', 'src/tokens.ts#uiTokens'), { color: { brand: '#00aa00', brandSoft: '#003300' } }, { defaultMode: 'light' })
`
                )
            )
            assert.deepEqual(codes, [])
            assert.match(css, backing('brand', '#00aa00'))
            assert.doesNotMatch(css, /#770000|#ff0000/u)
            assert.match(
                css,
                /:root, \[data-tx-mode="light"\] \{[^}]*color-scheme: light;/u
            )
            // The second contract keeps the package's family.
            assert.match(css, backing('accent', '#00ff00'))
        }, 240_000)

        test('prepare renders PackageTokens into the .tx/ schema, and the consumer type-checks against it', async () => {
            const library = await uiLibrary()
            const root = consumer(edge, [library], IMPORTS_UI)
            const session = await Session.start({ root, store: 'bypass' })
            try {
                await session.prepare()
            } finally {
                await session.dispose()
            }
            const schema = [...generated(root)].find(
                ([file]) =>
                    file.endsWith('/schema.d.ts') &&
                    !file.includes('/catalogue/')
            )![1]
            assert.match(
                schema,
                /readonly PackageTokens: \{\n {4}readonly "@acme\/ui": \{/u
            )
            assert.match(
                schema,
                /readonly "uiTokens": \{ readonly "color": \{ readonly "brand": /u
            )
            assert.match(schema, /readonly "src\/tokens\.ts#accentTokens": /u)
            assert.deepEqual(
                typeCheck(root, {
                    'src/check.ts': `import { tx } from '@tailwind-x/core'

const ui = tx.packageTokens('@acme/ui', 'uiTokens')
export const theme = tx.createTheme(ui, { color: { brand: ['#fff', '#000'], brandSoft: '#eee' } })
export const teal = tx.createThemeOverride(ui, { color: { brand: '#0f8f86' } })
export const hero = tx.style({ backgroundColor: ui.color.brand, color: 'text-brand-soft' })
// @ts-expect-error a contract the package does not ship
tx.packageTokens('@acme/ui', 'nope')
// @ts-expect-error a package the entry does not link
tx.packageTokens('@acme/other', 'uiTokens')
`,
                }),
                []
            )
        }, 240_000)

        test('a stored build gives the same CSS and types as the fresh build', async () => {
            const library = await uiLibrary()
            const root = consumer(
                edge,
                [library],
                `${IMPORTS_UI}export const hero = tx.style({ color: 'text-brand-soft' })\n`
            )
            const fresh = await committed(root, 'read-write')
            const stored = await committed(root, 'read-write')
            assert.match(fresh.css, backing('brand', '#770000'))
            assert.equal(stored.css, fresh.css)
            assert.deepEqual(stored.types, fresh.types)
            assert.ok(
                [...fresh.types.values()].some((text) =>
                    text.includes('readonly "@acme/ui": {')
                )
            )
        }, 360_000)

        test('a themes sidecar that fails authentication is TX1706', async () => {
            const library = await uiLibrary()
            const index = JSON.parse(
                library.files.get(library.index)!
            ) as PackageIndex
            const themes = Object.values(index.sidecars).find(
                (sidecar) => sidecar.kind === 'themes'
            )!
            // A family changed after packaging; the index still names the sidecar's packaged digest.
            const tampered = new Map(library.files)
            tampered.set(
                themes.file,
                library.files.get(themes.file)!.replace('#770000', '#123456')
            )
            assert.notEqual(
                tampered.get(themes.file),
                library.files.get(themes.file)
            )
            const { codes } = await outcome(
                consumer(edge, [library], IMPORTS_UI, tampered)
            )
            assert.deepEqual(codes, ['TX1706'])
        }, 240_000)

        test('a package no source imports is TX1610, and its tokens and themes still apply', async () => {
            const library = await uiLibrary()
            const { codes, css } = await outcome(
                consumer(
                    edge,
                    [library],
                    `import { tx } from '@tailwind-x/core'\nexport const hero = tx.style({ backgroundColor: 'bg-brand' })\n`
                )
            )
            assert.deepEqual(codes, ['TX1610'])
            assert.match(css, /\.bg-brand \{/u)
            assert.match(css, backing('brand', '#770000'))
        }, 240_000)
    })
