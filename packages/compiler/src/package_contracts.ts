import type { PackageStyleContract } from '@tailwind-x/model'

/**
 * The Style Contracts of the configured packages, as the session attributes an import to a package
 * (the specifier names the package, or the resolved file lies under its root). The compiler never learns how a
 * package resolves: it asks for the contract `exportName` names, imported by `fromModule` through `specifier`.
 */
export interface PackageContracts {
    contract(
        fromModule: string,
        specifier: string,
        exportName: string
    ): PackageStyleContract | undefined
}
