import type { TxDiagnostic } from '@tailwind-x/model'
import type { CommitResult } from '@tailwind-x/session'
import type { OutDirectory } from './out_directory.ts'
import { PackagePublicationLock } from './publication_lock.ts'

/** The bytes of one run's packages: files by `/`-separated path relative to the out-dir, and the subtrees they own. */
export interface PackageFiles {
    readonly files: ReadonlyMap<string, string | Uint8Array>
    /** Directories (relative to the out-dir) whose every file this run writes: any other file in them is stale. */
    readonly owned: readonly string[]
    /**
     * The files (of `files`) a reader takes as the package's commit: a linked package's index. They are replaced after
     * every other file of the publication.
     */
    readonly commitPoints?: readonly string[]
}

/** One target's packages and the out-dir they go to. */
export interface PublishedTarget {
    readonly out: OutDirectory
    readonly packages: PackageFiles
}

/** The output transaction a publication commits through (the session's `OutputTransaction`). */
export interface PublicationTransaction {
    stage(
        file: string,
        bytes: string | Uint8Array,
        configKey: string,
        options?: { readonly commitPoint?: boolean }
    ): void
    remove(file: string, configKey: string): void
    reclaimScratch(points: ReadonlyMap<string, string>): Promise<void>
    commit(): Promise<CommitResult>
}

/**
 * Publishes packages through one output transaction, like `tx build` (architecture §13): every target's files
 * are staged, every stale file of an owned subtree is removed with the commit, unchanged bytes are not rewritten, and
 * a transaction failure leaves every out-dir as it was. Every commit point (each linked index) is replaced last.
 * Lock-release failures after the commit are separate diagnostics.
 */
export class PackagePublication {
    readonly #transactionOf: (root: string) => PublicationTransaction
    readonly #lock = new PackagePublicationLock()

    constructor(transactionOf: (root: string) => PublicationTransaction) {
        this.#transactionOf = transactionOf
    }

    async publish(
        root: string,
        targets: readonly PublishedTarget[]
    ): Promise<
        CommitResult & { readonly diagnostics: readonly TxDiagnostic[] }
    > {
        const { result, diagnostics } = await this.#lock.holding(
            targets.map(({ out }) => out),
            () => this.#publish(root, targets)
        )
        return { ...result, diagnostics }
    }

    async #publish(
        root: string,
        targets: readonly PublishedTarget[]
    ): Promise<CommitResult> {
        const transaction = this.#transactionOf(root)
        const scratchPoints = new Map<string, string>()
        for (const { out, packages } of targets) {
            const stale: string[] = []
            for (const subtree of packages.owned)
                for (const file of await out.ownedFiles(subtree))
                    if (!packages.files.has(file)) stale.push(file)
            const points = new Set(packages.commitPoints ?? [])
            for (const point of points)
                scratchPoints.set(out.file(point), out.key)
            for (const [file, bytes] of packages.files)
                transaction.stage(out.file(file), bytes, out.key, {
                    commitPoint: points.has(file),
                })
            for (const file of stale)
                transaction.remove(out.file(file), out.key)
        }
        await transaction.reclaimScratch(scratchPoints)
        return transaction.commit()
    }
}
