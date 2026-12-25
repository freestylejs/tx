import type { Range } from '@tailwind-x/frontend'
import type { TxDiagnosticFields, TxErrorCode } from '@tailwind-x/model'
import type { TokenContract } from './contracts.ts'
import type { Family } from './family_projection.ts'

/** Where the election reports: a project module, or a rebound pseudo-module (an unlocated diagnostic). */
export type ThemeReport = (
    module: string,
    code: TxErrorCode,
    message: string,
    range: Range,
    fields?: TxDiagnosticFields
) => void

/**
 * The entry's root Theme Family (library reference C), after package families an application
 * family replaces are dropped. A local root wins (exactly one, TX1260). An entry with no root and no contract of its own
 * adopts the one package family offered as the producer's root; two or more offers are TX1608. Once there is a root,
 * every contract has one complete family (TX1252), and a local contract has one at most (TX1260).
 */
export class ThemeRoots {
    readonly #report: ThemeReport
    readonly #isLocal: (module: string) => boolean

    constructor(report: ThemeReport, isLocal: (module: string) => boolean) {
        this.#report = report
        this.#isLocal = isLocal
    }

    elect(
        local: readonly Family[],
        packaged: readonly Family[],
        contracts: readonly TokenContract[]
    ): Family | null {
        const byContract = new Map<TokenContract, Family>()
        for (const family of local) {
            const first = byContract.get(family.contract)
            if (first === undefined) {
                byContract.set(family.contract, family)
                continue
            }
            this.#report(
                family.module,
                'TX1260',
                `${family.contract.id} already has a complete Theme Family (${first.call.declaration ?? 'tx.createTheme()'}): use tx.createThemeOverride() for a variation.`,
                family.call.range
            )
        }
        for (const family of packaged)
            if (!byContract.has(family.contract))
                byContract.set(family.contract, family)
        const root = this.#root(
            local,
            packaged,
            contracts.filter((contract) => this.#isLocal(contract.module))
        )
        if (root !== null)
            for (const contract of contracts)
                if (!byContract.has(contract))
                    this.#report(
                        contract.module,
                        'TX1252',
                        `${contract.id} has no complete Theme Family: give every token a value with tx.createTheme().`,
                        contract.call.range
                    )
        return root
    }

    #root(
        local: readonly Family[],
        packaged: readonly Family[],
        own: readonly TokenContract[]
    ): Family | null {
        const roots = local.filter((family) => family.root)
        for (const extra of roots.slice(1))
            this.#report(
                extra.module,
                'TX1260',
                `The entry has more than one root Theme Family (${roots[0]!.call.declaration ?? 'tx.createTheme()'} is the first): pass { root: false } on the others.`,
                extra.call.range
            )
        if (roots.length > 0) return roots[0]!
        if (own.length > 0) {
            this.#report(
                own[0]!.module,
                'TX1260',
                `The entry declares ${own[0]!.id} but no root Theme Family: create one with tx.createTheme(tokens, values).`,
                own[0]!.call.range
            )
            return null
        }
        const offers = packaged.filter((family) => family.root)
        if (offers.length < 2) return offers[0] ?? null
        this.#report(
            offers[1]!.module,
            'TX1608',
            `The entry has no root Theme Family of its own, and several linked packages offer one (${offers.map((family) => family.contract.id.replace(/:.*$/u, '')).join(', ')}).`,
            [0, 0],
            {
                suggestedResolution:
                    'Create a root theme with tx.createTheme(), or re-theme the package whose theme should own the root with tx.createTheme(tx.packageTokens(pkg, name), values).',
            }
        )
        return null
    }
}
