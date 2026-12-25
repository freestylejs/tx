import type { TxCall } from '@tailwind-x/frontend'

/** A linked package's Token Contract rebound into the consumer entry (library reference D). */
export interface ReboundContract {
    /** `<package>:<module>#<export>`: the contract id of the consumer's projection. */
    readonly id: string
    /** The package that ships it. */
    readonly packageName: string
    /** Its tree as a `tx.defineTokens()` call of no source range (id -1, declared under its export name). */
    readonly call: TxCall & { readonly method: 'defineTokens' }
}

/** What `tx.packageTokens(pkg, name)` names: a rebound contract, or why none (TX1602, the choices listed). */
export type PackageTokenLookup =
    | { readonly kind: 'contract'; readonly contract: ReboundContract }
    | { readonly kind: 'missing'; readonly reason: string }

/**
 * The Token Contracts of the linked packages, by package name and contract name: the export name in its
 * declaring module, or `<module>#<export>` when several modules export that name. Lookup is by the package index's
 * identity, never by import paths. `PackageThemes` implements it from the packages' portable definitions.
 */
export interface PackageTokens {
    contract(packageName: string, name: string): PackageTokenLookup
    /** Every rebound contract of the linked packages: the entry compiler checks their namespaces post-load. */
    readonly contracts: readonly ReboundContract[]
}

/** The pseudo-module a rebound contract is designated in: never a project file. */
export const reboundModule = (id: string): string => `package:${id}`
