import fs from 'node:fs/promises'
import path from 'node:path'
import {
    asTxError,
    compareUtf8,
    type TxDiagnostic,
    TxError,
} from '@tailwind-x/model'
import { containedPath, type OutDirectory } from './out_directory.ts'

interface Hold {
    readonly directory: string
    readonly lock: string
    readonly made: string | undefined
}

/**
 * One publisher per physical output directory. The lock is an exclusive directory, not a PID check: a second publisher
 * cannot enter stale enumeration even if the first is another process. A killed publisher leaves its marker; recovery
 * is explicit only after all publishers of that directory have stopped. Readers do not take this lock.
 */
export class PackagePublicationLock {
    async holding<T>(
        outputs: readonly OutDirectory[],
        work: () => Promise<T>
    ): Promise<{
        readonly result: T
        readonly diagnostics: readonly TxDiagnostic[]
    }> {
        const held: Hold[] = []
        const seen = new Set<string>()
        let result: T
        try {
            const ordered = [...outputs].sort((a, b) =>
                compareUtf8(a.path, b.path)
            )
            for (const out of ordered) {
                const directory = await containedPath(
                    out.root,
                    out.path,
                    out.key
                )
                let made: string | undefined
                let lock = path.join(directory, '.tx-publish.lock')
                try {
                    made = await fs.mkdir(directory, { recursive: true })
                    const real = await fs.realpath(directory)
                    if (seen.has(real)) continue
                    lock = path.join(real, '.tx-publish.lock')
                    await fs.mkdir(lock)
                    seen.add(real)
                    held.push({ directory, lock, made })
                } catch (error) {
                    await this.#prune(directory, made)
                    throw this.#lockError('take', lock, error)
                }
            }
            result = await work()
        } catch (error) {
            const failures = await this.#release(held)
            if (failures.length === 0) throw error
            const failure = asTxError(error, 'TX0004')
            throw TxError.of([
                failure.diagnostic,
                ...failure.diagnostics.slice(1),
                ...failures,
            ])
        }
        // The commit succeeded. Lock cleanup cannot undo it or turn its result into a rejected publication.
        const failures = await this.#release(held)
        return {
            result,
            diagnostics: failures.map((failure) => ({
                ...failure,
                code: 'TX1611',
                message: `package publication committed; ${failure.message}`,
            })),
        }
    }

    async #release(held: readonly Hold[]): Promise<TxDiagnostic[]> {
        const failures: TxDiagnostic[] = []
        for (const { directory, lock, made } of held.toReversed()) {
            try {
                await fs.rmdir(lock)
                await this.#prune(directory, made)
            } catch (error) {
                failures.push(
                    this.#lockError('release', lock, error).diagnostic
                )
            }
        }
        return failures
    }

    #lockError(
        action: 'take' | 'release',
        lock: string,
        error: unknown
    ): TxError {
        const reason = error instanceof Error ? error.message : String(error)
        return new TxError(
            'TX0004',
            `cannot ${action} package publication lock ${lock}: ${reason}`,
            {
                details: { path: lock },
                suggestedResolution:
                    'Only one tx package publisher may write this directory. If a marker remains after a publisher stops, restore permissions, stop all publishers and remove the .tx-publish.lock directory before publishing again.',
            }
        )
    }

    /** A failed publication must not leave output directories it created, unless another writer has used them. */
    async #prune(directory: string, made: string | undefined): Promise<void> {
        if (made === undefined) return
        for (let at = directory; ; at = path.dirname(at)) {
            try {
                await fs.rmdir(at)
            } catch {
                return
            }
            if (at === made) return
        }
    }
}
