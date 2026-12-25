import path from 'node:path'
import type {
    PackageIndex,
    PackageMetadata,
    PackageStyleContract,
    PortableThemeFamily,
    PortableTokenContract,
} from '@tailwind-x/model'

/** One configured package, its index checked and trusted, every sidecar read (architecture §13 steps 1–6). */
export interface LinkedPackage {
    readonly specifier: string
    readonly name: string
    readonly version: string
    /** The installed package's directory: imports of files under it belong to the package. */
    readonly root: string
    /** The index's directory: every shard and sidecar stays inside it. */
    readonly directory: string
    readonly indexFile: string
    readonly index: PackageIndex
    readonly metadata: PackageMetadata
    readonly contracts: readonly PackageStyleContract[]
    readonly tokens: readonly PortableTokenContract[]
    readonly families: readonly PortableThemeFamily[]
    /** The files read, absolute: the index and every sidecar (revision inputs, the watch plan). */
    readonly files: readonly string[]
}

/** The modules an entry selects of one configured package, with their static dependencies. */
export interface PackageUse {
    readonly linked: LinkedPackage
    readonly modules: ReadonlySet<string>
}

/** Whether `file` lies strictly inside `directory` (both absolute). */
export function isInside(directory: string, file: string): boolean {
    const relative = path.relative(directory, file)
    return (
        relative !== '' &&
        !relative.startsWith('..') &&
        !path.isAbsolute(relative)
    )
}
