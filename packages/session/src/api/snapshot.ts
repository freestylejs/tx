import fs from 'node:fs'
import path from 'node:path'
import {
    compareUtf8,
    hashObject,
    type ReadEntry,
    sha256,
} from '@tailwind-x/model'
import type { EntryRevision, EntrySpec } from '../pipeline/entry_pipeline.ts'
import { InputContext } from '../project/input_context.ts'
import { ProviderSources } from '../project/provider_sources.ts'
import { isByteRead } from '../proposal/input_witness.ts'
import type {
    TxCssRoute,
    TxDigest,
    TxEntryInputGraph,
    TxEntrySnapshot,
    TxFileId,
    TxFileRecord,
    TxFileRole,
    TxGeneratedArtifact,
    TxProjectSnapshot,
    TxRevision,
    TxWatchContext,
    TxWatchPlan,
} from './contracts.ts'

/** What a snapshot is built from besides the committed entry revisions. */
export interface SnapshotContext {
    readonly root: string
    /** The config file, absolute. */
    readonly configFile: string
    /** Whether the config was evaluated from that file: the file is then an input of every entry (role `config`). */
    readonly configFromFile: boolean
    /** The digest of the normalized config. */
    readonly configDigest: string
    /** The generated root (`typegen.output`), absolute. */
    readonly generatedRoot: string
    /** The knowledge store directory, absolute: only TX writes it. */
    readonly storeDirectory: string
}

export const fileId = (file: string): TxFileId => path.resolve(file) as TxFileId

const byId = (left: { id: string }, right: { id: string }) =>
    compareUtf8(left.id, right.id)

/**
 * A committed revision as the session API reports it (architecture §10.5): each entry's input graph, its
 * knowledge digest, its artifacts and generated files, the project's watch plan and the revision id. Plain data: a
 * snapshot holds no compiler, host or store.
 */
export class SnapshotBuilder {
    readonly #context: SnapshotContext
    /** Digests of the entries' other files (Oxide reads them itself), by path, size and mtime. */
    readonly #digests = new Map<string, { stamp: string; digest: TxDigest }>()

    constructor(context: SnapshotContext) {
        this.#context = context
    }

    /**
     * The snapshot of `entries` (in configured order) with the `.tx/` files `generated` holds (absolute path → text). A
     * proposal passes its overlay: an overlaid file's digest is that of the batch's bytes, as `apply` would record it.
     */
    snapshot(
        entries: readonly EntryRevision[],
        generated: ReadonlyMap<string, string>,
        overlay: ReadonlyMap<string, string> = new Map()
    ): TxProjectSnapshot {
        const artifacts = [...generated]
            .sort(([left], [right]) => compareUtf8(left, right))
            .map(([file, content]) => artifact(file, content))
        const entryRoot = (id: string) =>
            path.join(this.#context.generatedRoot, 'types', id) + path.sep
        const own = (id: string) =>
            artifacts.filter((item) => item.file.startsWith(entryRoot(id)))
        const snapshots = new Map<string, TxEntrySnapshot>()
        for (const entry of entries)
            snapshots.set(
                entry.spec.id,
                this.#entry(entry, own(entry.spec.id), overlay)
            )
        const projectGenerated = artifacts.filter(
            (item) =>
                !entries.some((entry) =>
                    item.file.startsWith(entryRoot(entry.spec.id))
                )
        )
        return {
            revision: hashObject({
                entries: [...snapshots.values()].map((entry) => entry.digest),
                project: projectGenerated.map((item) => item.digest),
            }) as TxRevision,
            entries: snapshots,
            watchPlan: watchPlanOf(
                this.#context.root,
                this.#context.configFile,
                entries
            ),
            projectGenerated,
            generated: artifacts,
            generatedFiles: new Set(artifacts.map((item) => item.file)),
            ownedDirectories: [fileId(this.#context.storeDirectory)],
        }
    }

    #entry(
        entry: EntryRevision,
        generated: readonly TxGeneratedArtifact[],
        overlay: ReadonlyMap<string, string>
    ): TxEntrySnapshot {
        const inputGraph = this.#inputGraph(entry, overlay)
        const resolvedStateDigest = entry.summary.digest as TxDigest
        const artifacts = {
            css: entry.css,
            candidates: entry.candidates,
            diagnostics: entry.diagnostics,
        }
        return {
            entryId: entry.spec.id,
            inputGraph,
            resolvedStateDigest,
            artifacts,
            generated,
            linkedPackages: entry.linked.packages
                .map(({ name, version }) => `${name}@${version}`)
                .sort(compareUtf8),
            digest: hashObject({
                files: inputGraph.files,
                policy: inputGraph.policyDigest,
                config: inputGraph.configDigest,
                state: resolvedStateDigest,
                css: sha256(entry.css),
                candidates: entry.candidates,
                diagnostics: entry.diagnostics,
                generated: generated.map((item) => [item.file, item.digest]),
            }) as TxDigest,
        }
    }

    #inputGraph(
        entry: EntryRevision,
        overlay: ReadonlyMap<string, string>
    ): TxEntryInputGraph {
        const { root, configFile } = this.#context
        const unique = new Map<string, TxFileRecord>()
        const add = (file: string, digest: string, role: TxFileRole) =>
            unique.set(`${fileId(file)}\u0000${role}`, {
                id: fileId(file),
                digest: digest as TxDigest,
                role,
            })
        for (const [file, text] of entry.texts)
            add(file, sha256(text), 'source')
        for (const file of entry.others) {
            const text = overlay.get(file)
            const digest =
                text === undefined ? this.#digestOf(file) : sha256(text)
            if (digest !== null) add(file, digest, 'source')
        }
        if (this.#context.configFromFile) {
            const digest = this.#digestOf(configFile)
            if (digest !== null) add(configFile, digest, 'config')
        }
        // A linked package's index, sidecars and selected shards (role `package-manifest`).
        for (const file of entry.linked.files) {
            const digest = this.#digestOf(file)
            if (digest !== null) add(file, digest, 'package-manifest')
        }
        for (const read of entry.resolutionReads)
            if (read.digest !== null)
                add(
                    read.path,
                    read.digest,
                    read.kind === 'tsconfig'
                        ? 'resolver-metadata'
                        : 'package-manifest'
                )
        for (const read of entry.reads) {
            if (!isByteRead(read)) continue
            const file = path.resolve(root, read.path)
            add(file, read.digest!, roleOf(read, file, entry.spec, configFile))
        }
        const records = [...unique.values()].sort(
            (left, right) =>
                byId(left, right) || compareUtf8(left.role, right.role)
        )
        return {
            entryId: entry.spec.id,
            cssEntry: fileId(entry.spec.css),
            files: records,
            configDigest: this.#context.configDigest as TxDigest,
            policyDigest: hashObject(policyOf(root, entry.spec)) as TxDigest,
        }
    }

    /** The digest of a file Oxide scans; `null` when it is gone. Kept while its size and mtime stay. */
    #digestOf(file: string): TxDigest | null {
        let stat: fs.Stats
        try {
            stat = fs.statSync(file)
        } catch {
            return null
        }
        const stamp = `${stat.size}:${stat.mtimeMs}`
        const known = this.#digests.get(file)
        if (known?.stamp === stamp) return known.digest
        const digest = sha256(fs.readFileSync(file)) as TxDigest
        this.#digests.set(file, { stamp, digest })
        return digest
    }
}

/**
 * What a host watches for a revision: every file an entry depends on, the config, and each entry's `include` and
 * `@source` globs. A linked package is watched by its index alone: `tx package` replaces the index after every shard
 * and sidecar, and the index holds each one's digest, so its event is the package's commit and a revision it wakes
 * reads one consistent package. Shards and sidecars stay revision inputs.
 */
export type EntryWatchInputs = Pick<
    EntryRevision,
    'spec' | 'inputs' | 'reads' | 'sources'
> & {
    readonly linked: {
        readonly files: readonly string[]
        readonly packages: readonly { readonly index: string }[]
    }
}

export function watchPlanOf(
    root: string,
    configFile: string,
    entries: readonly EntryWatchInputs[],
    awaited: readonly string[] = [],
    specs: readonly EntrySpec[] = entries.map((entry) => entry.spec),
    purpose: 'build' | 'repair' = 'build'
): TxWatchPlan {
    const files = new Set<string>([fileId(configFile), ...awaited.map(fileId)])
    const contexts = new Map<string, TxWatchContext>()
    const context = (
        directory: string,
        include: readonly string[],
        exclude: readonly string[],
        configKey?: string
    ) => {
        for (const value of new InputContext(
            directory,
            include,
            exclude,
            configKey,
            purpose
        ).contexts())
            contexts.set(JSON.stringify(value), value)
    }
    for (const spec of specs) {
        files.add(fileId(spec.css))
        if (spec.files !== undefined)
            for (const file of spec.files) files.add(fileId(file))
        else context(root, spec.sources, spec.exclude, `entries.${spec.id}`)
    }
    for (const entry of entries) {
        const packaged = new Set(entry.linked.files)
        for (const linked of entry.linked.packages)
            packaged.delete(linked.index)
        for (const file of entry.inputs)
            if (!packaged.has(file)) files.add(fileId(file))
        for (const read of entry.reads)
            if (read.kind !== 'directory' && read.kind !== 'env')
                files.add(fileId(path.resolve(root, read.path)))
        for (const value of new ProviderSources(entry.sources).contexts())
            contexts.set(JSON.stringify(value), value)
    }
    return {
        files: [...files].sort(compareUtf8) as TxFileId[],
        contexts: [...contexts.values()].sort(
            (left, right) =>
                compareUtf8(left.directory, right.directory) ||
                compareUtf8(
                    JSON.stringify(left.include),
                    JSON.stringify(right.include)
                )
        ),
    }
}

/** Each entry's CSS route (session reference §14), by entry id: the CSS entry a request names, and its linked packages. */
export function cssRoutes(snapshot: TxProjectSnapshot): readonly TxCssRoute[] {
    return Object.freeze(
        [...snapshot.entries.values()]
            .sort((left, right) => compareUtf8(left.entryId, right.entryId))
            .map((entry) =>
                Object.freeze({
                    entryId: entry.entryId,
                    cssEntry: entry.inputGraph.cssEntry,
                    linkedPackages: entry.linkedPackages,
                })
            )
    )
}

function roleOf(
    read: ReadEntry,
    file: string,
    spec: EntrySpec,
    configFile: string
): TxFileRole {
    if (file === spec.css) return 'css-entry'
    if (file === configFile) return 'config'
    if (read.kind === 'manifest') return 'package-manifest'
    return 'tailwind-dependency'
}

/** What decides an entry's files and outputs besides the config digest (`inputGraph.policyDigest`). */
function policyOf(root: string, spec: EntrySpec) {
    const relative = (file: string) =>
        path.relative(root, file).split(path.sep).join('/')
    return {
        entry: spec.id,
        css: relative(spec.css),
        sources: spec.sources,
        exclude: spec.exclude,
        cssCandidates: spec.cssCandidates,
        tailwindAutoSource: spec.tailwindAutoSource,
        output: relative(spec.output),
    }
}

function artifact(file: string, content: string): TxGeneratedArtifact {
    return {
        file: fileId(file),
        kind: 'type',
        content,
        digest: sha256(content) as TxDigest,
    }
}
