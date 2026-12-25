import path from 'node:path'
import { isBlocking, type TxDiagnostic, TxError } from '@tailwind-x/model'
import type {
    PackageIdentity,
    PackageSource,
    Revision,
    Session,
} from '@tailwind-x/session'
import { OutDirectory } from './out_directory.ts'
import {
    type PackageManifest,
    packageIdentityOf,
    readPackageManifest,
} from './package_identity.ts'
import {
    PackagePublication,
    type PublicationTransaction,
    type PublishedTarget,
} from './package_publication.ts'
import {
    type PackageFlags,
    type PackageRequest,
    packageRequestOf,
    type PackageTargetName,
} from './package_request.ts'
import type { PackagedEntry, PackageTarget } from './package_target.ts'
import { UnshippedClasses } from './unshipped_classes.ts'

/** A run's package, checked before anything is written: the identity, and each target with its contained out-dir. */
interface PreparedPackage {
    readonly identity: PackageIdentity
    readonly manifest: PackageManifest
    readonly entries: readonly string[]
    readonly targets: readonly {
        readonly target: PackageTarget
        readonly out: OutDirectory
    }[]
}

/** What one packaging of a committed revision gave: its diagnostics, and each entry it published. */
export interface PackageOutcome {
    readonly diagnostics: readonly TxDiagnostic[]
    /** Whether the package transaction committed; post-commit cleanup diagnostics do not undo it. */
    readonly published: boolean
    readonly packaged: readonly PackagedEntry[]
}

/**
 * The lifecycle of `tx package` and each cycle of `tx package --watch` (architecture §13): preflight the
 * targets and identity before any writes, stage the revision without publishing, then publish its CSS and types as
 * `tx build` does. Package every configured target and publish them all in one output transaction, each linked index
 * last. A package failure does not undo a completed build.
 * An entry's classes that no packaged module applies warn once (TX1908), whatever the targets.
 */
export class PackageCycle {
    readonly #targets: ReadonlyMap<PackageTargetName, PackageTarget>
    readonly #publication: PackagePublication
    readonly #unshipped = new UnshippedClasses()

    constructor(
        targets: readonly PackageTarget[],
        transactionOf: (root: string) => PublicationTransaction
    ) {
        this.#targets = new Map(targets.map((target) => [target.name, target]))
        this.#publication = new PackagePublication(transactionOf)
    }

    async run(
        session: Session,
        flags: PackageFlags,
        stage: () => Promise<Revision>
    ): Promise<{ revision: Revision; outcome: PackageOutcome }> {
        const prepared = await this.#prepare(session, flags)
        const revision = await stage()
        return {
            revision,
            outcome: await this.#publish(session, revision, prepared),
        }
    }

    async #prepare(
        session: Session,
        flags: PackageFlags
    ): Promise<PreparedPackage> {
        const request: PackageRequest = packageRequestOf(
            flags,
            session.config.config.package
        )
        const manifest = await readPackageManifest(session.root)
        const identity = packageIdentityOf(manifest, request)
        const specs = session.config.entries(
            request.entries.length > 0 ? request.entries : undefined
        )
        const targets = []
        for (const { name, outDir, key } of request.targets) {
            const target = this.#targets.get(name)
            if (target === undefined)
                throw new TxError(
                    'TX1601',
                    `the ${name} target is not available in this build of tx`
                )
            const out = await OutDirectory.resolve(session.root, outDir, key)
            // An owned subtree that would be written through a link is refused before the build writes anything.
            for (const spec of specs)
                for (const subtree of target.owned(spec.id))
                    await out.ownedFiles(subtree)
            await target.preflight(session)
            targets.push({ target, out })
        }
        return {
            identity,
            manifest,
            entries: specs.map((spec) => spec.id),
            targets,
        }
    }

    /** Publishes the staged revision and its packages. */
    async #publish(
        session: Session,
        revision: Revision,
        prepared: PreparedPackage
    ): Promise<PackageOutcome> {
        const diagnostics: TxDiagnostic[] = [...revision.diagnostics]
        if (diagnostics.some(isBlocking))
            return { diagnostics, published: false, packaged: [] }
        let committed: readonly PackagedEntry[] | null = null
        try {
            // The entries' CSS and the `.tx/` types in one output transaction, as `tx build` publishes them; their former
            // outputs go when the packages are published too.
            diagnostics.push(
                ...(await session.publish(revision, 'keep')).diagnostics
            )
            const sources: PackageSource[] = []
            for (const entry of revision.entries.keys()) {
                const source = await session.packageSource(
                    entry,
                    prepared.identity
                )
                diagnostics.push(
                    ...(await this.#unshipped.of(source, async (names) => {
                        const { validate: answers } = await session.candidates(
                            entry,
                            ['validate'],
                            names
                        )
                        return new Set(
                            names.filter((_, at) => {
                                const answer = answers[at]
                                return answer?.valid === true && answer.emits
                            })
                        )
                    }))
                )
                sources.push(source)
            }
            const published: PublishedTarget[] = []
            const packaged: PackagedEntry[] = []
            for (const { target, out } of prepared.targets) {
                const result = await target.package({
                    session,
                    revision,
                    sources,
                    identity: prepared.identity,
                    manifest: prepared.manifest,
                    out,
                })
                diagnostics.push(...result.diagnostics)
                published.push({ out, packages: result })
                packaged.push(...result.packaged.map(portable))
            }
            if (diagnostics.some(isBlocking))
                return { diagnostics, published: false, packaged: [] }
            const result = await this.#publication.publish(
                session.root,
                published
            )
            committed = packaged
            diagnostics.push(...result.diagnostics)
            await session.removeFormerOutputs(revision)
            return { diagnostics, published: true, packaged }
        } catch (error) {
            if (!(error instanceof TxError)) throw error
            return {
                diagnostics: [...diagnostics, ...error.diagnostics],
                published: committed !== null,
                packaged: committed ?? [],
            }
        }
    }
}

const portable = (item: PackagedEntry): PackagedEntry => ({
    ...item,
    path: item.path.split(path.sep).join('/'),
})
