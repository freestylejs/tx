import {
    type EntryState,
    type FactAnswer,
    type LinkedPackage,
    type ModuleLinks,
    type PackageContracts,
    PackageSelection,
    PackageShardCheck,
    PackageThemes,
    type PackageUse,
} from '@tailwind-x/compiler'
import type { ModuleAnalysis } from '@tailwind-x/frontend'
import {
    compareUtf8,
    type PackageModuleShard,
    type PortableThemes,
    type TxDiagnostic,
    type TxTrustConfig,
} from '@tailwind-x/model'
import { PackageSet } from './package_set.ts'
import { PackageTrust } from './package_trust.ts'

/** What an entry takes from its linked packages in one run. */
export interface EntryPackageUse {
    readonly packages: readonly LinkedPackage[]
    readonly uses: readonly PackageUse[]
    /** Every class the selected shards apply: the entry's Tailwind compiles them (UTF-8 order). */
    readonly candidates: readonly string[]
    /** Every package file read (index, sidecars, shards), absolute: revision inputs and the watch plan. */
    readonly files: readonly string[]
    /** TX1610 for a configured package that selects nothing. */
    readonly diagnostics: readonly TxDiagnostic[]
    /** The compiler's port to the packages' Style Contracts. */
    readonly contracts: PackageContracts
    /**
     * Every linked package's Token Contracts and Theme Families, rebound into the entry: the theme pass's
     * `packages` and the compiler's `tx.packageTokens()` port. They apply whether or not a source imports the package.
     */
    readonly themes: PackageThemes
    /**
     * Each shard class against the entry's facts: it must be a utility (TX1602) under the key it ships with (TX1605),
     * and under `adapter-only` trust none of the project's own utilities (TX1606).
     */
    verify(
        facts: { fact(candidate: string): FactAnswer | undefined },
        state: EntryState
    ): TxDiagnostic[]
}

const NO_CONTRACTS: PackageContracts = { contract: () => undefined }

/** An entry without packages: nothing is read. */
const NONE: EntryPackageUse = Object.freeze({
    packages: [],
    uses: [],
    candidates: [],
    files: [],
    diagnostics: [],
    contracts: NO_CONTRACTS,
    themes: new PackageThemes([]),
    verify: () => [],
})

/**
 * An entry's linked packages through one run: load and trust each configured package, select its shards from the
 * entry's analyzed sources (and the text of the files TX does not parse), read the selected shards, and verify their
 * classes once the facts are in. Missing index diagnostics carry the attempted paths for the session's input ledger.
 */
export class EntryPackages {
    readonly #root: string

    constructor(root: string) {
        this.#root = root
    }

    async prepare(
        specifiers: readonly string[] | undefined,
        trust: TxTrustConfig | undefined,
        analyzed: {
            readonly modules: ReadonlyMap<string, ModuleAnalysis>
            readonly paths: ModuleLinks
            readonly others: readonly string[]
        },
        read: (files: readonly string[]) => Promise<ReadonlyMap<string, string>>
    ): Promise<EntryPackageUse> {
        if (specifiers === undefined || specifiers.length === 0) return NONE
        const policy = new PackageTrust(trust)
        const set = new PackageSet(this.#root, policy)
        return set.read(specifiers, async (packages, readShards) => {
            const selection = new PackageSelection(packages)
            const { uses, diagnostics } = selection.select(
                analyzed.modules,
                analyzed.paths,
                await read(analyzed.others)
            )
            const files = packages.flatMap((linked) => linked.files)
            const shards = new Map<LinkedPackage, PackageModuleShard[]>()
            for (const use of uses) {
                const loaded = await readShards(use.linked, use.modules)
                shards.set(use.linked, loaded.shards)
                files.push(...loaded.files)
            }
            const check = new PackageShardCheck(shards, policy.requiresBuiltIn)
            const candidates = new Set<string>()
            for (const list of shards.values())
                for (const shard of list)
                    for (const candidate of shard.module.candidates)
                        candidates.add(candidate)
            return {
                packages,
                uses,
                candidates: [...candidates].sort(compareUtf8),
                files,
                diagnostics,
                contracts: selection.contracts(analyzed.paths),
                themes: new PackageThemes(
                    packages.map((linked) => ({
                        name: linked.name,
                        themes: portableThemesOf(linked),
                    }))
                ),
                verify: (facts, state) => check.check(facts, state),
            } satisfies EntryPackageUse
        })
    }
}

const byId = (left: { id: string }, right: { id: string }) =>
    compareUtf8(left.id, right.id)

/** A package's tokens and themes sidecars, by declaring module (`<module>#<export>` ids), modules in UTF-8 order. */
export function portableThemesOf(linked: LinkedPackage): PortableThemes {
    const modules = new Map<
        string,
        {
            contracts: LinkedPackage['tokens'][number][]
            families: LinkedPackage['families'][number][]
        }
    >()
    const moduleOf = (id: string) => {
        const moduleId = id.slice(0, id.lastIndexOf('#'))
        let module = modules.get(moduleId)
        if (module === undefined)
            modules.set(moduleId, (module = { contracts: [], families: [] }))
        return module
    }
    for (const contract of linked.tokens)
        moduleOf(contract.id).contracts.push(contract)
    for (const family of linked.families)
        moduleOf(family.id).families.push(family)
    return {
        modules: [...modules]
            .sort(([left], [right]) => compareUtf8(left, right))
            .map(([moduleId, module]) => ({
                moduleId,
                contracts: module.contracts.sort(byId),
                families: module.families.sort(byId),
            })),
    }
}
