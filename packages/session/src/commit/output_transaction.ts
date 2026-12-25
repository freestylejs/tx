import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { compareUtf8, type TxDiagnostic, TxError } from '@tailwind-x/model'
import { isUnchangedFile } from './unchanged_file.ts'

/**
 * The transactional commit (architecture §9 D6, I9): every output of a revision is
 * staged in a temporary sibling, then all replace their targets together, and
 * every file the revision no longer produces is removed with them. A failure
 * in any phase restores every previous file's bytes and mtime, and removes what the commit created.
 * Cleanup failures remain visible along with any failed rollback step.
 * An output whose bytes are already on disk
 * is not written, so its mtime stays.
 *
 * Replacement order is a rule: every other output first (UTF-8 order), then every commit point (a linked package's
 * index, which holds each of its files' digests; UTF-8 order), then the removals. A reader woken by a commit point
 * finds every file it names in place, and nothing it still names is removed before it is replaced.
 */

/** A phase a test may fail, to prove the commit's atomicity (I9). */
export type CommitPhase = 'stage' | 'backup' | 'replace' | 'cleanup'

/** Fault injection: called before each step; throwing fails the commit there. */
export type CommitFaults = (phase: CommitPhase, file: string) => void

export interface CommitResult {
    /** Outputs whose bytes changed, in UTF-8 order. */
    readonly written: readonly string[]
    /** Outputs whose bytes were already on disk. */
    readonly unchanged: readonly string[]
    /** Files the commit removed, in UTF-8 order. */
    readonly removed: readonly string[]
}

interface Step {
    readonly file: string
    /** The staged bytes' path; `null` for a removal. */
    readonly staged: string | null
    backup: string | null
    previous: Previous | null
    replaced: boolean
}

type Previous = { readonly atime: number; readonly mtime: number } & (
    | {
          readonly kind: 'file'
          readonly bytes: Uint8Array
          readonly mode: number
      }
    | { readonly kind: 'symlink'; readonly target: string }
)

/** How an output is staged: a commit point is replaced after every other output. */
export interface StageOptions {
    readonly commitPoint?: boolean
}

export class OutputTransaction {
    readonly #root: string
    readonly #outputs = new Map<string, string | Uint8Array>()
    readonly #commitPoints = new Set<string>()
    /** Each removed file, with the digest its bytes must have (`null`: any). */
    readonly #removals = new Map<string, string | null>()
    readonly #faults: CommitFaults

    constructor(root: string, faults: CommitFaults = () => undefined) {
        this.#root = root
        this.#faults = faults
    }

    /**
     * Stages `bytes` for `file` (absolute or relative to the root); `configKey` names it in errors. A commit point is
     * replaced after every other output.
     */
    stage(
        file: string,
        bytes: string | Uint8Array,
        configKey: string,
        options: StageOptions = {}
    ): void {
        const absolute = this.#claim(file, configKey)
        this.#outputs.set(absolute, bytes)
        if (options.commitPoint === true) this.#commitPoints.add(absolute)
    }

    /**
     * Removes `file` (absolute or relative to the root) with the commit: a
     * generated file the revision no longer produces. A file already absent is
     * nothing to do; directories the removal empties go after the commit. With `digest`, the file goes only while its
     * bytes are still those: one that changed, or became a symbolic link, stays.
     */
    remove(
        file: string,
        configKey: string,
        digest: string | null = null
    ): void {
        this.#removals.set(this.#claim(file, configKey), digest)
    }

    #claim(file: string, configKey: string): string {
        const absolute = path.resolve(this.#root, file)
        const relative = path.relative(this.#root, absolute)
        if (
            relative === '' ||
            relative.startsWith('..') ||
            path.isAbsolute(relative)
        )
            throw new TxError(
                'TX0004',
                `${configKey} ${file} is outside the project root ${this.#root}`,
                { details: { key: configKey, path: absolute } }
            )
        if (this.#outputs.has(absolute) || this.#removals.has(absolute))
            throw new TxError(
                'TX0004',
                `two outputs write ${relative}; ${configKey} overlaps another output`,
                { details: { key: configKey, path: absolute } }
            )
        return absolute
    }

    /** Stale siblings of indexes from interrupted publications; call only while holding their publisher locks. */
    async reclaimScratch(points: ReadonlyMap<string, string>): Promise<void> {
        const canonical = new Map<string, string>()
        const directories = new Map<
            string,
            {
                directory: string
                indexes: Map<string, string>
            }
        >()
        for (const [file, key] of points) {
            const absolute = path.resolve(this.#root, file)
            const directory = path.dirname(absolute)
            let real = canonical.get(directory)
            if (real === undefined) {
                real = await this.#canonical(directory)
                canonical.set(directory, real)
            }
            let group = directories.get(real)
            if (group === undefined) {
                group = { directory, indexes: new Map() }
                directories.set(real, group)
            }
            group.indexes.set(path.basename(absolute), key)
        }
        // Match exact index names after stripping one or more transaction scratch suffixes.
        for (const { directory, indexes } of directories.values()) {
            const names = await fs
                .readdir(directory)
                .catch((error: unknown) => {
                    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
                        return []
                    throw error
                })
            for (const name of names) {
                let stem = name
                for (;;) {
                    const suffix = /\.[0-9a-f]{12}\.tx-(?:tmp|old)$/u.exec(stem)
                    if (suffix === null) break
                    stem = stem.slice(0, suffix.index)
                    const key = indexes.get(stem)
                    if (key === undefined) continue
                    this.remove(path.join(directory, name), key)
                    break
                }
            }
        }
    }

    async commit(): Promise<CommitResult> {
        try {
            await this.#containOutputs()
        } catch (error) {
            throw asCommitError(error)
        }
        const files = [...this.#outputs.keys()].sort(compareUtf8)
        const unchanged: string[] = []
        const changed: string[] = []
        for (const file of files)
            if (await this.#same(file, this.#outputs.get(file)!))
                unchanged.push(file)
            else changed.push(file)
        const steps: Step[] = []
        const created: string[] = []
        const ordered = [
            ...changed.filter((file) => !this.#commitPoints.has(file)),
            ...changed.filter((file) => this.#commitPoints.has(file)),
        ]
        try {
            for (const file of ordered) {
                this.#faults('stage', file)
                await this.#ensureParent(file, created)
                const staged = scratchPath(file, 'tmp')
                steps.push({
                    file,
                    staged,
                    backup: null,
                    previous: null,
                    replaced: false,
                })
                await fs.writeFile(staged, this.#outputs.get(file)!, {
                    flag: 'wx',
                })
            }
            for (const file of [...this.#removals.keys()].sort(compareUtf8))
                steps.push({
                    file,
                    staged: null,
                    backup: null,
                    previous: null,
                    replaced: false,
                })
            for (const step of steps) {
                this.#faults('backup', step.file)
                step.backup = await this.#backup(step.file)
                if (step.backup !== null)
                    step.previous = await this.#remember(step.backup)
            }
            for (const step of steps) {
                // A removal whose file is absent has nothing to replace.
                if (step.staged === null && step.backup === null) continue
                if (step.staged === null && !(await this.#removable(step.file)))
                    continue
                this.#faults('replace', step.file)
                if (step.staged === null) await fs.rm(step.file)
                else await fs.rename(step.staged, step.file)
                step.replaced = true
            }
        } catch (error) {
            const rollback = await this.#rollback(steps, created)
            throw TxError.of([
                ...asCommitError(error).diagnostics,
                ...rollback,
            ] as [TxDiagnostic, ...TxDiagnostic[]])
        }
        const cleanup: TxDiagnostic[] = []
        for (const step of steps) {
            if (step.backup === null) continue
            try {
                this.#faults('cleanup', step.file)
                await fs.rm(step.backup, { force: true })
            } catch (error) {
                const reason =
                    error instanceof Error ? error.message : String(error)
                cleanup.push(
                    new TxError(
                        'TX0004',
                        `output cleanup of ${path.relative(this.#root, step.backup)} failed: ${reason}`,
                        {
                            location: { file: step.backup, line: 1, column: 1 },
                            suggestedResolution:
                                'Correct the output directory permissions and retry the build.',
                        }
                    ).diagnostic
                )
            }
        }
        if (cleanup.length > 0) {
            const rollback = await this.#rollback(steps, created)
            throw TxError.of([...cleanup, ...rollback] as [
                TxDiagnostic,
                ...TxDiagnostic[],
            ])
        }
        const removed = steps
            .filter((step) => step.staged === null && step.replaced)
            .map((step) => step.file)
        for (const file of removed) await this.#pruneParents(file)
        return { written: changed, unchanged, removed }
    }

    /** Validate every target before staging any output, including missing descendants of linked directories. */
    async #containOutputs(): Promise<void> {
        const root = await fs.realpath(this.#root)
        const destinations = new Set<string>()
        for (const file of [
            ...this.#outputs.keys(),
            ...this.#removals.keys(),
        ]) {
            const resolved = await this.#canonical(file)
            const relative = path.relative(root, resolved)
            if (
                relative === '..' ||
                relative.startsWith(`..${path.sep}`) ||
                path.isAbsolute(relative)
            )
                throw new TxError(
                    'TX0004',
                    `output ${path.relative(this.#root, file)} leaves the project through a symbolic link`,
                    {
                        details: { path: file },
                        suggestedResolution:
                            'Use output directories whose real paths stay inside the project.',
                    }
                )
            // Rename replaces this directory entry, even when the leaf itself is a symlink.
            const destination = path.join(
                await this.#canonical(path.dirname(file)),
                path.basename(file)
            )
            if (destinations.has(destination))
                throw new TxError(
                    'TX0004',
                    `two outputs overlap through a symbolic link at ${path.relative(this.#root, file)}`
                )
            destinations.add(destination)
        }
    }

    /** Resolve a target through its deepest existing ancestor, including paths not created yet. */
    async #canonical(file: string): Promise<string> {
        let ancestor = file
        for (;;) {
            try {
                await fs.lstat(ancestor)
                break
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                    throw error
                const parent = path.dirname(ancestor)
                if (parent === ancestor) throw error
                ancestor = parent
            }
        }
        return path.resolve(
            await fs.realpath(ancestor),
            path.relative(ancestor, file)
        )
    }

    async #removable(file: string): Promise<boolean> {
        const digest = this.#removals.get(file) ?? null
        return (
            digest === null || (await isUnchangedFile(this.#root, file, digest))
        )
    }

    /** Removes the directories a removal left empty, up to the root; nonempty parents end pruning. */
    async #pruneParents(file: string): Promise<void> {
        let directory = path.dirname(file)
        while (directory !== this.#root && directory.startsWith(this.#root)) {
            try {
                await fs.rmdir(directory)
            } catch {
                return
            }
            directory = path.dirname(directory)
        }
    }

    async #same(file: string, bytes: string | Uint8Array): Promise<boolean> {
        try {
            const current = await fs.readFile(file)
            return current.equals(
                typeof bytes === 'string' ? Buffer.from(bytes) : bytes
            )
        } catch {
            return false
        }
    }

    /**
     * The previous file, kept for a rollback's rename, or `null` when there is none: a hard link (same inode: bytes
     * and mtime kept), or, where the filesystem has no hard links (FAT, exFAT, Windows Node on a WSL path), a copy.
     */
    async #backup(file: string): Promise<string | null> {
        const backup = scratchPath(file, 'old')
        try {
            await fs.link(file, backup)
            return backup
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        }
        return this.#copy(file, backup)
    }

    /**
     * A copy with the file's bytes, mode and times (a link output: a link to the same target), or `null` when there is
     * no previous file: such a filesystem can refuse the link before it finds the file absent.
     */
    async #copy(file: string, backup: string): Promise<string | null> {
        const stat = await fs.lstat(file).catch((error: unknown) => {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
            throw error
        })
        if (stat === null) return null
        if (stat.isSymbolicLink()) {
            await fs.symlink(await fs.readlink(file), backup)
            await fs.lutimes(backup, stat.atime, stat.mtime)
        } else {
            await fs.copyFile(file, backup, fs.constants.COPYFILE_EXCL)
            await fs.chmod(backup, stat.mode)
            await fs.utimes(backup, stat.atime, stat.mtime)
        }
        return backup
    }

    async #ensureParent(file: string, created: string[]): Promise<void> {
        const first = await fs.mkdir(path.dirname(file), { recursive: true })
        if (first !== undefined) created.push(first)
    }

    /** Recovery remains possible after an earlier backup was removed during cleanup. */
    async #remember(file: string): Promise<Previous> {
        const stat = await fs.lstat(file)
        const times = { atime: stat.atimeMs / 1000, mtime: stat.mtimeMs / 1000 }
        return stat.isSymbolicLink()
            ? { ...times, kind: 'symlink', target: await fs.readlink(file) }
            : {
                  ...times,
                  kind: 'file',
                  bytes: await fs.readFile(file),
                  mode: stat.mode,
              }
    }

    async #restore(file: string, previous: Previous): Promise<void> {
        const staged = scratchPath(file, 'tmp')
        try {
            if (previous.kind === 'symlink') {
                await fs.symlink(previous.target, staged)
                await fs.lutimes(staged, previous.atime, previous.mtime)
            } else {
                await fs.writeFile(staged, previous.bytes, { flag: 'wx' })
                await fs.chmod(staged, previous.mode)
                await fs.utimes(staged, previous.atime, previous.mtime)
            }
            await fs.rename(staged, file)
        } finally {
            await fs.rm(staged, { force: true })
        }
    }

    /** Puts every previous file back and removes everything the commit made. */
    async #rollback(steps: readonly Step[], created: readonly string[]) {
        const errors: TxDiagnostic[] = []
        const attempt = async (work: () => Promise<unknown>) => {
            try {
                await work()
            } catch (error) {
                errors.push(...asCommitError(error).diagnostics)
            }
        }
        const replaced = steps.filter((step) => step.replaced)
        const points = replaced.filter((step) =>
            this.#commitPoints.has(step.file)
        )
        const payloads = replaced.filter(
            (step) => !this.#commitPoints.has(step.file)
        )
        const restore = (step: Step) =>
            attempt(async () => {
                if (step.backup !== null) {
                    try {
                        await fs.rename(step.backup, step.file)
                    } catch (error) {
                        if (
                            (error as NodeJS.ErrnoException).code !==
                                'ENOENT' ||
                            step.previous === null
                        )
                            throw error
                        await this.#restore(step.file, step.previous)
                    }
                } else {
                    await fs.rm(step.file, { force: true })
                }
            })
        // Restore what the old indexes name before switching any index back. If restoration itself fails,
        // keep the still-published generation's payloads rather than reclaiming files its index may name.
        for (const step of payloads.toReversed())
            if (step.previous !== null) await restore(step)
        if (errors.length === 0)
            for (const step of points.toReversed()) await restore(step)
        if (errors.length === 0)
            for (const step of payloads.toReversed())
                if (step.previous === null) await restore(step)
        for (const step of steps) {
            const { staged, backup } = step
            if (staged !== null)
                await attempt(() => fs.rm(staged, { force: true }))
            if (!step.replaced && backup !== null)
                await attempt(() => fs.rm(backup, { force: true }))
        }
        if (errors.length === 0)
            for (const directory of created.toReversed())
                await attempt(() =>
                    fs.rm(directory, { recursive: true, force: true })
                )
        return errors
    }
}

function scratchPath(file: string, kind: 'tmp' | 'old'): string {
    return `${file}.${randomBytes(6).toString('hex')}.tx-${kind}`
}

function asCommitError(error: unknown): TxError {
    if (error instanceof TxError) return error
    const message = error instanceof Error ? error.message : String(error)
    return new TxError(
        'TX0004',
        `the outputs could not be written: ${message}`,
        {
            suggestedResolution:
                'Make the output directories writable; nothing was changed.',
        }
    )
}
