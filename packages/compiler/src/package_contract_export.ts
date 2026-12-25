import type { ModuleAnalysis } from '@tailwind-x/frontend'
import { compareUtf8, type PackageStyleContract } from '@tailwind-x/model'
import { Designator, type ModuleLinks } from './designator.ts'
import { declarationId } from './themes/names.ts'

export interface PackageContractExportInput {
    /** The committed entry's analyses, by absolute module path. */
    readonly modules: ReadonlyMap<string, ModuleAnalysis>
    readonly links: ModuleLinks
    /** The project root: module ids are relative to it, `/`-separated. */
    readonly root: string
}

/**
 * The producer's half of package Style Contracts: every name any module of the entry exports that
 * designates a `tx.defineStyleContract()` (through re-exports and aliases), as `{module, exportName, name, keys}` in the
 * declaring module's `contracts-<h24>` sidecar. Names are package-wide (library reference G), so a consumer finds a contract
 * by the name it imports, among the modules the index's `exports` lists for that name.
 */
export class PackageContractExport {
    readonly #input: PackageContractExportInput
    readonly #designator: Designator

    constructor(input: PackageContractExportInput) {
        this.#input = input
        this.#designator = new Designator(input.modules, input.links)
    }

    /** The contracts by declaring module id, each sorted by export name; modules in UTF-8 order. */
    export(): ReadonlyMap<string, readonly PackageStyleContract[]> {
        const byModule = new Map<string, Map<string, PackageStyleContract>>()
        for (const [path, analysis] of this.#input.modules)
            for (const record of analysis.exports) {
                const target = this.#designator.exported(path, record.name)
                if (target.kind !== 'contract') continue
                const module = this.#moduleId(target.module)
                const contracts = byModule.get(module) ?? new Map()
                byModule.set(module, contracts)
                contracts.set(record.name, {
                    module,
                    exportName: record.name,
                    name:
                        target.call.name?.value ??
                        target.call.declaration ??
                        record.name,
                    keys: (target.call.keys ?? []).map((key) => key.value),
                })
            }
        return new Map(
            [...byModule]
                .sort(([left], [right]) => compareUtf8(left, right))
                .map(([module, contracts]) => [
                    module,
                    [...contracts.values()].sort((left, right) =>
                        compareUtf8(left.exportName, right.exportName)
                    ),
                ])
        )
    }

    #moduleId(module: string): string {
        return declarationId(this.#input.root, module, '', 0).slice(0, -1)
    }
}
