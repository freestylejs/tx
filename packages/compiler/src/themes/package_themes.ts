import type { TxCall } from '@tailwind-x/frontend'
import {
    compareUtf8,
    type PortableThemes,
    type PortableTokenGroup,
    type ThemeMode,
} from '@tailwind-x/model'
import type {
    PackageTokenLookup,
    PackageTokens,
    ReboundContract,
} from '../package_tokens.ts'
import { themeValuesIR, tokenGroupIR } from './portable_ir.ts'

/** One linked package's portable definitions, as its tokens and themes sidecars carry them. */
export interface LinkedThemes {
    /** The package name of its index (`@acme/ui`). */
    readonly name: string
    readonly themes: PortableThemes
}

/** A linked package's Theme Family rebound into the consumer entry. */
export interface ReboundFamily {
    /** `<package>:<module>#<export>`. */
    readonly id: string
    readonly packageName: string
    /** The rebound id of the contract it themes. */
    readonly contract: string
    /** Whether it was the producer's root, after the producer's own election. */
    readonly producerRoot: boolean
    readonly defaultMode: ThemeMode
    /** Its values as a `tx.createTheme()` call of no source range, which the theme pass resolves as a local family's. */
    readonly call: TxCall & { readonly method: 'createTheme' }
}

/** The names a generated `tx.packageTokens()` accepts for one package, each with its contract's tree. */
export interface PackageTokenNames {
    readonly packageName: string
    readonly names: readonly {
        readonly name: string
        readonly groups: PortableTokenGroup
    }[]
}

/**
 * The consumer's rebinding of linked package themes (library reference B): each package's portable
 * Token Contracts and Theme Families under the contract id `<package>:<module>#<export>`, read back as the IR the theme
 * pass checks, and `tx.packageTokens(pkg, name)` looked up by the package's own identity.
 */
export class PackageThemes implements PackageTokens {
    readonly contracts: readonly ReboundContract[]
    readonly families: readonly ReboundFamily[]
    readonly #linked: readonly LinkedThemes[]
    readonly #packages: readonly string[]

    constructor(linked: readonly LinkedThemes[]) {
        const sorted = [...linked].sort((left, right) =>
            compareUtf8(left.name, right.name)
        )
        this.#linked = sorted
        this.#packages = sorted.map((item) => item.name)
        this.contracts = sorted.flatMap(({ name, themes }) =>
            themes.modules.flatMap((module) =>
                module.contracts.map((contract): ReboundContract => ({
                    id: rebound(name, contract.id),
                    packageName: name,
                    call: {
                        id: -1,
                        range: [0, 0],
                        declaration: exportOf(contract.id),
                        method: 'defineTokens',
                        groups: tokenGroupIR(contract.groups),
                    },
                }))
            )
        )
        this.families = sorted.flatMap(({ name, themes }) =>
            themes.modules.flatMap((module) =>
                module.families.map((family): ReboundFamily => ({
                    id: rebound(name, family.id),
                    packageName: name,
                    contract: rebound(name, family.contract),
                    producerRoot: family.producerRoot,
                    defaultMode: family.defaultMode,
                    call: {
                        id: -1,
                        range: [0, 0],
                        declaration: exportOf(family.id),
                        method: 'createTheme',
                        contract: { kind: 'dynamic', range: [0, 0] },
                        values: themeValuesIR(family.values),
                        builder: null,
                        defaultMode: {
                            value: family.defaultMode,
                            range: [0, 0],
                        },
                        root: family.producerRoot,
                    },
                }))
            )
        )
    }

    contract(packageName: string, name: string): PackageTokenLookup {
        if (!this.#packages.includes(packageName))
            return {
                kind: 'missing',
                reason:
                    this.#packages.length === 0
                        ? `${packageName} is not a linked package of this entry, which links none`
                        : `${packageName} is not a linked package of this entry; the linked packages are ${this.#packages.join(', ')}`,
            }
        const own = this.contracts.filter(
            (contract) => contract.packageName === packageName
        )
        const ids = own.map((contract) => local(contract))
        const matches = own.filter((contract) =>
            name.includes('#')
                ? local(contract) === name
                : contract.call.declaration === name
        )
        if (matches.length === 1)
            return { kind: 'contract', contract: matches[0]! }
        if (matches.length > 1)
            return {
                kind: 'missing',
                reason: `${name} is ambiguous: several modules of ${packageName} export it; write one of ${matches.map(local).join(', ')}`,
            }
        return {
            kind: 'missing',
            reason:
                ids.length === 0
                    ? `${packageName} ships no Token Contract`
                    : `${packageName} has no Token Contract ${name}; its contracts are ${ids.join(', ')}`,
        }
    }

    /** For typegen: each package's accepted names, a unique export name and every `<module>#<export>`, sorted. */
    names(): readonly PackageTokenNames[] {
        return this.#linked.map(({ name, themes: portable }) => {
            const contracts = portable.modules.flatMap(
                (module) => module.contracts
            )
            const byExport = new Map<string, number>()
            for (const contract of contracts) {
                const exported = exportOf(contract.id)
                byExport.set(exported, (byExport.get(exported) ?? 0) + 1)
            }
            const names = contracts.flatMap((contract) => {
                const exported = exportOf(contract.id)
                const full = { name: contract.id, groups: contract.groups }
                return byExport.get(exported) === 1
                    ? [{ name: exported, groups: contract.groups }, full]
                    : [full]
            })
            return {
                packageName: name,
                names: names.sort((left, right) =>
                    compareUtf8(left.name, right.name)
                ),
            }
        })
    }
}

const rebound = (packageName: string, id: string): string =>
    `${packageName}:${id}`

/** `src/tokens.ts#uiTokens` → `uiTokens`. */
const exportOf = (id: string): string => id.slice(id.lastIndexOf('#') + 1)

/** A rebound contract's id within its package: `<module>#<export>`. */
const local = (contract: ReboundContract): string =>
    contract.id.slice(contract.packageName.length + 1)
