/**
 * Live-test support for linked packages: a library packaged with `packageSource()` and
 * `LinkedWriter` (its files in memory), installed under an app's `node_modules`, a package file rewritten with every
 * digest recomputed (a package built elsewhere), and a build's outcome whether it commits diagnostics or rejects.
 */
import { PackageFiles, type PackageIndex, TxError } from '@tailwind-x/model'
import { type Edge, edgeProject, type ProjectFiles } from '@tailwind-x/testkit'
import { LinkedWriter } from '../../packages/linked_writer.ts'
import { type Revision, Session } from '../../session.ts'

export interface Library {
    readonly name: string
    readonly index: string
    readonly files: ReadonlyMap<string, string>
}

/** A plain library: one module applying classes, one module of plain strings, one loaded lazily. */
export const PLAIN_LIBRARY: ProjectFiles = {
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/button.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-4', color: 'text-red-500' } })
export const buttonClass = tx.className(styles.base)
`,
    'src/card.ts': `export const card = 'rounded-lg'\nexport const lazy = () => import('./lazy')\n`,
    'src/lazy.ts': `export const lazyClass = 'underline'\n`,
}

/** `files` (a library project) packaged as `name@1.0.0`, linked target, in memory. */
export async function packageLibrary(
    edge: Edge,
    files: ProjectFiles,
    name: string
): Promise<Library> {
    const session = await Session.start({
        root: edgeProject(edge, files),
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
        return { name, index: linked.index, files: linked.files }
    } finally {
        await session.dispose()
    }
}

/** Where a library's files are installed in a consumer, relative to its root. */
export const installedDirectory = (library: Library): string =>
    `node_modules/${library.name}/dist/tx`

export interface ConsumerOptions {
    /** Replaces the files of each library, by name. */
    readonly files?: ReadonlyMap<string, ReadonlyMap<string, string>>
    /** The entry CSS (default `@import "tailwindcss";`). */
    readonly css?: string
    /** The packages the allowlist trusts (default every library). */
    readonly allow?: readonly string[]
    readonly include?: string
}

/** An app linking `libraries` (each installed with its files) whose sources are `sources`. */
export function consumerProject(
    edge: Edge,
    libraries: readonly Library[],
    sources: ProjectFiles,
    options: ConsumerOptions = {}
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
        installed[`${base}/index.js`] = 'export {}\n'
        for (const [file, text] of options.files?.get(library.name) ??
            library.files)
            installed[`${installedDirectory(library)}/${file}`] = text
    }
    const names = libraries.map((library) => library.name)
    return edgeProject(edge, {
        ...installed,
        'tx.config.ts': `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: [${JSON.stringify(options.include ?? './src/**/*.ts')}],
        output: './dist/app.css',
      },
    },
    packages: ${JSON.stringify(names)},
    trust: { packageAllowlist: ${JSON.stringify(options.allow ?? names)} },
}
`,
        'src/styles.css': options.css ?? '@import "tailwindcss";\n',
        ...sources,
    })
}

/** The library's index, parsed. */
export const indexOf = (library: Library): PackageIndex =>
    JSON.parse(library.files.get(library.index)!) as PackageIndex

/** The library's files with its index changed by `change`, the manifest digest recomputed and the signature dropped. */
export function withIndex(
    library: Library,
    change: (index: PackageIndex) => PackageIndex,
    files: ReadonlyMap<string, string> = library.files
): Map<string, string> {
    const next = new Map(files)
    const {
        manifestDigest: _digest,
        signature: _signature,
        ...body
    } = change(JSON.parse(next.get(library.index)!) as PackageIndex)
    next.set(
        library.index,
        PackageFiles.text({
            ...body,
            manifestDigest: PackageFiles.digest(body),
        })
    )
    return next
}

/** The library's files with one package file (a shard or sidecar) changed and its reference's digest recomputed. */
export function withFile(
    library: Library,
    file: string,
    change: (value: Record<string, unknown>) => Record<string, unknown>
): Map<string, string> {
    const value = change(
        JSON.parse(library.files.get(file)!) as Record<string, unknown>
    )
    const files = new Map(library.files)
    files.set(file, PackageFiles.text(value))
    const digest = PackageFiles.digest(value)
    return withIndex(
        library,
        (index) => ({
            ...index,
            modules: Object.fromEntries(
                Object.entries(index.modules).map(([id, reference]) => [
                    id,
                    reference.file === file
                        ? { ...reference, digest }
                        : reference,
                ])
            ),
            sidecars: Object.fromEntries(
                Object.entries(index.sidecars).map(([id, reference]) => [
                    id,
                    reference.file === file
                        ? { ...reference, digest }
                        : reference,
                ])
            ),
        }),
        files
    )
}

export interface Outcome {
    readonly revision: Revision | null
    readonly codes: readonly string[]
    readonly messages: string
    readonly css: string
    /** Every package file the entry read (absolute), empty when the build rejected. */
    readonly files: readonly string[]
}

/** A build of `root`: its diagnostics and CSS, or the codes of the build's rejection. */
export async function outcome(root: string): Promise<Outcome> {
    const session = await Session.start({
        root,
        css: 'served',
        store: 'bypass',
    })
    try {
        const revision = await session.build()
        const entries = [...revision.entries.values()]
        return {
            revision,
            codes: revision.diagnostics.map((item) => item.code),
            messages: revision.diagnostics
                .map((item) => item.message)
                .join('\n'),
            css: entries[0]?.css ?? '',
            files: entries.flatMap((entry) => entry.linked.files),
        }
    } catch (error) {
        if (!(error instanceof TxError)) throw error
        return {
            revision: null,
            codes: error.diagnostics.map((item) => item.code),
            messages: error.diagnostics.map((item) => item.message).join('\n'),
            css: '',
            files: [],
        }
    } finally {
        await session.dispose()
    }
}
