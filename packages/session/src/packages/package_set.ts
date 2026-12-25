import fs from 'node:fs/promises'
import path from 'node:path'
import {
    compareUtf8,
    type PackageIndex,
    type PackageMetadata,
    PackageMetadataSchema,
    type PackageModuleShard,
    PackageContractsSchema,
    PackageReader,
    type PackageSidecarReference,
    type PackageStyleContract,
    PackageThemesSchema,
    PackageTokensSchema,
    type PortableThemeFamily,
    type PortableTokenContract,
    type Schema,
    TxError,
} from '@tailwind-x/model'
import { isInside, type LinkedPackage } from '@tailwind-x/compiler'
import { PackageLocator } from './package_locator.ts'
import type { PackageTrust } from './package_trust.ts'

// A sidecar that fails authentication is reported by its kind (diagnostics reference TX1609, TX1706).
const SIDECAR_CODES = {
    metadata: 'TX1601',
    contracts: 'TX1609',
    tokens: 'TX1609',
    themes: 'TX1706',
} as const

/**
 * Loads an entry's configured packages, in the order of the contract: the index's shape and digest, then trust, then
 * every sidecar, each contained in the index's directory (realpath) and authenticated by the index. Shards are read
 * only on demand, for the modules an entry selects (`shards`).
 */
export class PackageSet {
    readonly #locator: PackageLocator
    readonly #trust: PackageTrust
    readonly #reader = new PackageReader()

    constructor(root: string, trust: PackageTrust) {
        this.#locator = new PackageLocator(root)
        this.#trust = trust
    }

    /**
     * A complete read is one attempt: index, trust, sidecars, selection and selected shards. Reclamation or rollback
     * can remove a payload between reads. Start over from authenticated indexes, never reuse any part of that attempt.
     * The last failure is not masked: persistent corruption under an unchanged index still fails authentication.
     */
    async read<T>(
        specifiers: readonly string[],
        use: (
            packages: readonly LinkedPackage[],
            shards: (
                linked: LinkedPackage,
                ids: Iterable<string>
            ) => Promise<{
                shards: PackageModuleShard[]
                files: string[]
            }>
        ) => Promise<T>
    ): Promise<T> {
        const attempts = 3
        for (let attempt = 1; ; attempt++) {
            try {
                return await use(await this.#load(specifiers), (linked, ids) =>
                    this.#shards(linked, ids)
                )
            } catch (error) {
                if (!(error instanceof PayloadReadFailure)) throw error
                if (attempt === attempts) throw error.cause
            }
        }
    }

    async #load(specifiers: readonly string[]): Promise<LinkedPackage[]> {
        const loaded = new Map<string, LinkedPackage>()
        for (const specifier of specifiers) {
            const located = await this.#locator.locate(specifier)
            if (loaded.has(located.index)) continue
            const directory = path.dirname(located.index)
            const index = this.#reader.index(
                await fs.readFile(located.index, 'utf8'),
                located.index
            )
            this.#trust.check(index, located.index)
            const files = [located.index]
            const read = async <
                T extends {
                    readonly package: string
                    readonly version: string
                },
            >(
                id: string,
                reference: PackageSidecarReference,
                schema: Schema<T>
            ): Promise<T> => {
                return payloadRead(async () => {
                    const file = await contained(
                        directory,
                        reference.file,
                        index
                    )
                    files.push(file)
                    try {
                        return this.#reader.sidecar(
                            await fs.readFile(file, 'utf8'),
                            file,
                            index,
                            reference,
                            schema
                        )
                    } catch (error) {
                        if (
                            error instanceof TxError &&
                            error.diagnostic.code === 'TX1601'
                        )
                            throw new TxError(
                                SIDECAR_CODES[reference.kind],
                                error.diagnostic.message,
                                error.diagnostic.suggestedResolution
                                    ? {
                                          suggestedResolution:
                                              error.diagnostic
                                                  .suggestedResolution,
                                      }
                                    : {}
                            )
                        throw error
                    }
                })
            }
            let metadata: PackageMetadata | null = null
            const contracts: PackageStyleContract[] = []
            const tokens: PortableTokenContract[] = []
            const families: PortableThemeFamily[] = []
            for (const id of Object.keys(index.sidecars).sort(compareUtf8)) {
                const reference = index.sidecars[id]!
                if (reference.kind === 'metadata')
                    metadata = await read(id, reference, PackageMetadataSchema)
                else if (reference.kind === 'contracts')
                    contracts.push(
                        ...(await read(id, reference, PackageContractsSchema))
                            .contracts
                    )
                else if (reference.kind === 'tokens')
                    tokens.push(
                        ...(await read(id, reference, PackageTokensSchema))
                            .contracts
                    )
                else
                    families.push(
                        ...(await read(id, reference, PackageThemesSchema))
                            .families
                    )
            }
            loaded.set(located.index, {
                specifier,
                name: index.package,
                version: index.version,
                root: located.root,
                directory,
                indexFile: located.index,
                index,
                metadata: metadata!,
                contracts,
                tokens,
                families,
                files,
            })
        }
        return [...loaded.values()]
    }

    /** The shards of `moduleIds` (each listed by the index), contained and authenticated, with the files read. */
    async #shards(
        linked: LinkedPackage,
        moduleIds: Iterable<string>
    ): Promise<{ shards: PackageModuleShard[]; files: string[] }> {
        const shards: PackageModuleShard[] = []
        const files: string[] = []
        for (const moduleId of [...moduleIds].sort(compareUtf8)) {
            const reference = linked.index.modules[moduleId]!
            shards.push(
                await payloadRead(async () => {
                    const file = await contained(
                        linked.directory,
                        reference.file,
                        linked.index
                    )
                    files.push(file)
                    return this.#reader.moduleShard(
                        await fs.readFile(file, 'utf8'),
                        file,
                        linked.index,
                        moduleId,
                        reference
                    )
                })
            )
        }
        return { shards, files }
    }
}

/** A failed authenticated payload read is the only failure that can warrant starting a new generation. */
class PayloadReadFailure extends Error {
    constructor(cause: unknown) {
        super('Linked package payload read failed', { cause })
    }
}

async function payloadRead<T>(read: () => Promise<T>): Promise<T> {
    try {
        return await read()
    } catch (error) {
        throw new PayloadReadFailure(error)
    }
}

/** A file the index routes to, as a realpath inside the index's directory (TX1602 when it escapes or is missing). */
async function contained(
    directory: string,
    relative: string,
    index: PackageIndex
): Promise<string> {
    const lexical = path.resolve(directory, relative)
    const real = await fs.realpath(lexical).catch(() => null)
    const base = await fs.realpath(directory)
    if (real === null)
        throw new TxError(
            'TX1602',
            `the linked package ${index.package}@${index.version} is missing ${relative}`,
            {
                suggestedResolution: 'Reinstall the package.',
            }
        )
    if (!isInside(base, real))
        throw new TxError(
            'TX1602',
            `the linked package ${index.package}@${index.version} routes ${relative} outside its directory`,
            {
                suggestedResolution:
                    'Reinstall the package; a package file may not leave the package.',
            }
        )
    return real
}
