import {
    compareUtf8,
    PACKAGE_FORMAT,
    PACKAGE_TX_ABI,
    PackageFiles,
    type PackageIndex,
    type PackageIndexBody,
    type PackageModuleReference,
    type PackageModuleShard,
    type PackageSidecarReference,
    type PackageSigner,
} from '@tailwind-x/model'
import { PackageExportMap } from './export_map.ts'
import type { PackageSource } from './package_source.ts'

/** The files of a linked package, relative to the out-dir (`package.linked`), with their text; and the index digest for the report. */
export interface LinkedTarget {
    readonly files: ReadonlyMap<string, string>
    readonly index: string
    readonly manifestDigest: string
}

/**
 * Writes the linked target of one committed entry (architecture §13): the routing index
 * `<entry>.txm`, a shard for each module that applies classes or declares contracts, tokens or themes, and the
 * metadata, contracts, tokens and themes sidecars. Bytes depend only on the source's project-relative content and the
 * package identity (I11); the index is signed when a signer is given.
 */
export class LinkedWriter {
    readonly #signer: PackageSigner | null

    constructor(signer: PackageSigner | null = null) {
        this.#signer = signer
    }

    write(source: PackageSource): LinkedTarget {
        const identity = {
            format: PACKAGE_FORMAT,
            txAbi: PACKAGE_TX_ABI,
            package: source.identity.name,
            version: source.identity.version,
        } as const
        const entry = source.entryId
        const files = new Map<string, string>()
        const sidecars: Record<string, PackageSidecarReference> = {}
        const own = new Map<string, string[]>()
        const sidecar = (
            kind: PackageSidecarReference['kind'],
            id: string,
            value: unknown,
            moduleId?: string
        ): void => {
            const digest = PackageFiles.digest(value)
            const file = PackageFiles.sidecar(entry, id, digest)
            files.set(file, PackageFiles.text(value))
            sidecars[id] = { kind, file, digest }
            if (moduleId !== undefined)
                own.set(moduleId, [...(own.get(moduleId) ?? []), id])
        }
        sidecar('metadata', 'metadata', {
            ...identity,
            tailwindPrefix: source.prefix,
            tailwindVersion: source.tailwindVersion,
        })
        for (const module of source.modules)
            if (module.contracts.length > 0)
                sidecar(
                    'contracts',
                    PackageFiles.sidecarId('contracts', module.moduleId),
                    {
                        ...identity,
                        contracts: module.contracts,
                    },
                    module.moduleId
                )
        for (const module of source.themes.modules) {
            if (module.contracts.length > 0)
                sidecar(
                    'tokens',
                    PackageFiles.sidecarId('tokens', module.moduleId),
                    {
                        ...identity,
                        contracts: module.contracts,
                    },
                    module.moduleId
                )
            if (module.families.length > 0)
                sidecar(
                    'themes',
                    PackageFiles.sidecarId('themes', module.moduleId),
                    {
                        ...identity,
                        families: module.families,
                    },
                    module.moduleId
                )
        }
        const shards = new Set(
            source.modules
                .filter(
                    (module) =>
                        module.candidates.length > 0 || own.has(module.moduleId)
                )
                .map((module) => module.moduleId)
        )
        const map = new PackageExportMap(
            source.modules,
            shards,
            source.identity.name
        ).build()
        const modules: Record<string, PackageModuleReference> = {}
        for (const module of source.modules) {
            if (!shards.has(module.moduleId)) continue
            const shard: PackageModuleShard = {
                ...identity,
                moduleId: module.moduleId,
                module: {
                    candidates: module.candidates,
                    assignments: module.assignments,
                },
            }
            const digest = PackageFiles.digest(shard)
            const file = PackageFiles.moduleShard(
                entry,
                module.moduleId,
                digest
            )
            files.set(file, PackageFiles.text(shard))
            modules[module.moduleId] = {
                file,
                digest,
                dependencies: map.dependencies.get(module.moduleId) ?? [],
                sidecars: [
                    'metadata',
                    ...(own.get(module.moduleId) ?? []),
                ].sort(compareUtf8),
            }
        }
        const body: PackageIndexBody = {
            ...identity,
            producerEntryKind: 'logical',
            modules,
            sidecars,
            exports: map.exports,
            imports: map.imports,
        }
        const manifestDigest = PackageFiles.digest(body)
        const signature = this.#signer?.sign(body, manifestDigest)
        const index: PackageIndex = {
            ...body,
            manifestDigest,
            ...(signature ? { signature } : {}),
        }
        const indexFile = PackageFiles.index(entry)
        files.set(indexFile, PackageFiles.text(index))
        return {
            files: new Map([...files].sort(([a], [b]) => compareUtf8(a, b))),
            index: indexFile,
            manifestDigest,
        }
    }
}
