import type { TxDiagnostic } from '@tailwind-x/model'
import type {
    PackageIdentity,
    PackageSource,
    Revision,
    Session,
} from '@tailwind-x/session'
import type { OutDirectory } from './out_directory.ts'
import type { PackageManifest } from './package_identity.ts'
import type { PackageFiles } from './package_publication.ts'
import type { PackageTargetName } from './package_request.ts'

/** What a target packages: the committed revision of one one-shot session, and where the package goes. */
export interface PackagingRun {
    readonly session: Session
    readonly revision: Revision
    /** The packaged entries, in config order: every target packages the same sources. */
    readonly sources: readonly PackageSource[]
    readonly identity: PackageIdentity
    readonly manifest: PackageManifest
    readonly out: OutDirectory
}

/** One packaged entry, as pretty output prints it: `packaged <entry>: <digest> -> <path>`. */
export interface PackagedEntry {
    readonly entry: string
    readonly digest: string
    /** Where the entry's package is, relative to the project root, `/`-separated. */
    readonly path: string
}

export interface TargetResult extends PackageFiles {
    readonly packaged: readonly PackagedEntry[]
    readonly diagnostics: readonly TxDiagnostic[]
}

/** A package target: the files of every packaged entry. A blocking diagnostic in the result stops the publication. */
export interface PackageTarget {
    readonly name: PackageTargetName
    /** The subtrees of the out-dir an entry's package owns: their stale files are removed when it is published. */
    owned(entryId: string): readonly string[]
    /** Refuses what the target cannot package (a signing key out of the project) before the build writes anything. */
    preflight(session: Session): Promise<void>
    package(run: PackagingRun): Promise<TargetResult>
}
