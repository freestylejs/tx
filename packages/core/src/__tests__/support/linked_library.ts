/**
 * A real library for the hosts' linked-package e2e: `@acme/ui`, packaged by `tx package` with both
 * targets from one project, installed under an app's `node_modules` the way a registry install lays it out, its
 * `package.json` naming the precompiled JavaScript (`main`) and the linked index (`txManifest`). The library's CSS entry
 * writes one authored rule, so its precompiled foundation names an authored companion.
 */
import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
    type Edge,
    edgeProject,
    linkPackage,
    writeProjectFiles,
} from '@tailwind-x/testkit'

const here = path.dirname(fileURLToPath(import.meta.url))
export const RUNTIME = path.resolve(here, '../../../../runtime')
/** The `tx` executable from source: these tests run `tx package` as a user runs it, in a process of its own. */
const TX_BIN = path.resolve(here, '../../../../core/src/bin.ts')

/** `tx <args>` in `cwd`, on the workspace sources; throws with its output when it fails. */
function tx(cwd: string, args: readonly string[]): void {
    const result = spawnSync(
        process.execPath,
        ['--conditions=@tailwind-x/source', TX_BIN, ...args],
        {
            cwd,
            encoding: 'utf8',
            timeout: 120_000,
            env: { ...process.env, NO_COLOR: '1', TX_FORMAT: 'line' },
        }
    )
    if (result.status !== 0)
        throw new Error(
            `tx ${args.join(' ')} exited ${result.status}:\n${result.stdout}\n${result.stderr}`
        )
}

/**
 * The library's CSS entry: Tailwind, one theme variable of its own, and one authored component rule reading it. A
 * linking app defines no `--color-acme-ink`, so the companion's fallback carries its value (library reference F).
 */
export const LIBRARY_CSS =
    '@import "tailwindcss";\n@theme {\n  --color-acme-ink: #123456;\n}\n@layer components {\n  .acme-shell {\n    border-width: 3px;\n    color: var(--color-acme-ink);\n  }\n}\n'

const LIBRARY = {
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': LIBRARY_CSS,
    'src/card.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({
    base: { padding: 'p-6', color: 'text-slate-700' },
    on: { backgroundColor: 'bg-sky-100' },
})
export const card = (on: boolean) => tx.className(styles.base, on && styles.on)
`,
    'src/badge.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { margin: 'mt-4', borderRadius: 'rounded-lg', backgroundColor: 'bg-amber-200' } })
export const badge = tx.className(styles.base)
`,
    'src/extra.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { margin: 'mb-9' } })
export const extra = tx.className(styles.base)
`,
    'src/index.ts': `export { card } from './card.js'\nexport { badge } from './badge.js'\nexport { extra } from './extra.js'\n`,
    'package.json': JSON.stringify({
        name: '@acme/ui',
        version: '1.0.0',
        type: 'module',
        dependencies: { '@tailwind-x/runtime': '^1.0.0' },
    }),
}

/** Where the installed package keeps each target's output. */
const LINKED = 'dist/tx/linked'
const PRECOMPILED = 'dist/tx/precompiled'

/** A packaged library: its package name and the installed package's files (relative to its directory) with their text. */
export interface PackedLibrary {
    readonly name: string
    readonly files: ReadonlyMap<string, string>
}

/** The classes the app selects (card and badge) and the one it does not (extra). */
export const SELECTED = [
    'p-6',
    'text-slate-700',
    'bg-sky-100',
    'mt-4',
    'rounded-lg',
    'bg-amber-200',
]
export const UNSELECTED = 'mb-9'

/** Each element an app renders: its id, its class from the library, and Tailwind's class list for it. */
export const ELEMENTS = [
    { id: 'off', control: 'p-6 text-slate-700' },
    { id: 'on', control: 'p-6 text-slate-700 bg-sky-100' },
    { id: 'badge', control: 'mt-4 rounded-lg bg-amber-200' },
    { id: 'shell', control: 'acme-shell' },
] as const

export const PROPERTIES = [
    'padding-top',
    'margin-top',
    'color',
    'background-color',
    'border-top-left-radius',
    'border-top-width',
]

/** The app's library import, as module code: every element's class. */
export const APP_IMPORT = `import { badge, card } from '@acme/ui'\nexport const classes = { off: card(false), on: card(true), badge, shell: 'acme-shell' }\n`

/** Every file of a directory, relative and `/`-separated, with its text. */
function tree(directory: string, prefix: string, into: Map<string, string>) {
    for (const file of readdirSync(directory, {
        recursive: true,
        encoding: 'utf8',
    }).sort()) {
        const absolute = path.join(directory, file)
        if (statSync(absolute).isFile())
            into.set(
                `${prefix}/${file.split(path.sep).join('/')}`,
                readFileSync(absolute, 'utf8')
            )
    }
}

/**
 * A library packaged with both targets on `edge`: the installed package's files. Default `@acme/ui@1.0.0`; `files`
 * packages another library (its `package.json` names it), `main` names the precompiled module its `main` points at, and
 * `change` edits a library file before packaging (a new release).
 */
export async function packLibrary(
    edge: Edge,
    options: {
        readonly files?: Readonly<Record<string, string>>
        readonly main?: string
        readonly version?: string
        readonly change?: (files: Record<string, string>) => void
    } = {}
): Promise<PackedLibrary> {
    const files: Record<string, string> = { ...(options.files ?? LIBRARY) }
    options.change?.(files)
    // Both targets, named in the library's config: one `tx package` writes them from one revision.
    files['tx.config.ts'] = files['tx.config.ts']!.replace(
        'export default {',
        `export default { package: { linked: '${LINKED}', precompiled: '${PRECOMPILED}' },`
    )
    const name = (JSON.parse(files['package.json']!) as { name: string }).name
    const root = edgeProject(edge, files)
    linkPackage(root, '@tailwind-x/runtime', RUNTIME)
    const version = options.version ?? '1.0.0'
    tx(root, ['package', '--version', version])
    const packed = new Map<string, string>()
    tree(path.join(root, LINKED), LINKED, packed)
    tree(path.join(root, PRECOMPILED), PRECOMPILED, packed)
    packed.set(
        'package.json',
        JSON.stringify({
            name,
            version,
            type: 'module',
            main: `./${PRECOMPILED}/.tx-source/app/${options.main ?? 'src/index.js'}`,
            txManifest: `${LINKED}/app.txm`,
            dependencies: { '@tailwind-x/runtime': '^1.0.0' },
        })
    )
    return { name, files: packed }
}

/** The installed package's directory under `app`. */
export const installedDirectory = (app: string, name = '@acme/ui'): string =>
    path.join(app, 'node_modules', name)

/**
 * Installs `library` under `app`'s `node_modules` (a copy, as a registry install makes), replacing any installed
 * release, and links the runtime its precompiled JavaScript may import. Returns the files written, absolute.
 */
export function installLibrary(app: string, library: PackedLibrary): string[] {
    const directory = installedDirectory(app, library.name)
    rmSync(directory, { recursive: true, force: true })
    writeProjectFiles(directory, Object.fromEntries(library.files))
    linkPackage(app, '@tailwind-x/runtime', RUNTIME)
    return [...library.files.keys()].map((file) => path.join(directory, file))
}

/** `library` with every precompiled CSS marker naming `version`: a precompiled build of another release. */
export function withMarkerVersion(
    library: PackedLibrary,
    version: string
): PackedLibrary {
    const marker = `/*! tx-precompiled ${library.name}@`
    const remarked = (text: string) =>
        text.startsWith(marker)
            ? `${marker}${version}${text.slice(text.indexOf(' ', marker.length))}`
            : text
    return {
        name: library.name,
        files: new Map(
            [...library.files].map(([file, text]) => [
                file,
                file.endsWith('.css') ? remarked(text) : text,
            ])
        ),
    }
}

/** The `packages` and `trust` a config linking `name` adds. */
export const linking = (name: string): string =>
    `packages: ['${name}'], trust: { packageAllowlist: ['${name}'] }`

/** The `packages` and `trust` a config linking `@acme/ui` adds. */
export const LINKING = linking('@acme/ui')

/** How many rules for `.name` the CSS holds (minified or not). */
export const rulesOf = (css: string, name: string): number =>
    css.match(new RegExp(`\\.${name}\\s*\\{`, 'gu'))?.length ?? 0
