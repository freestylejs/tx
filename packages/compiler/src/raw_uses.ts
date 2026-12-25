/**
 * Raw class consumers (docs/guides/styling.md "Passing styles around"): the frontend finds the static references that
 * reach a raw class consumer in a module (`ModuleAnalysis.rawUses`); this designates each across the entry and
 * decides. A style — a `tx.style()`, a member of a `tx.create()`, a `tx.compose()` — is not a class string: TX1502. A
 * whole `tx.create()` result is a container of styles: TX1504. A runtime value, an empty one, a condition or anything
 * else that is not a style says nothing.
 */
import type { ModuleAnalysis, ValueNode } from '@tailwind-x/frontend'
import type { Designator } from './designator.ts'
import type { ModuleDiagnostics } from './diagnostics.ts'

type Finding =
    | { readonly code: 'TX1502'; readonly label: string }
    | {
          readonly code: 'TX1504'
          readonly origin: 'tx.create()' | 'tx.slotRecipe()'
      }

export class RawUses {
    readonly #designator: Designator

    constructor(designator: Designator) {
        this.#designator = designator
    }

    /** Reports each raw use of `module` that a style or a sheet reaches, at the place the frontend gave. */
    check(
        module: string,
        analysis: ModuleAnalysis,
        diagnostics: ModuleDiagnostics
    ): void {
        for (const use of analysis.rawUses) {
            const findings = this.#leaves(use.value).flatMap((leaf) =>
                this.#finding(module, analysis, leaf)
            )
            const style = findings.find((item) => item.code === 'TX1502')
            if (style?.code === 'TX1502')
                diagnostics.add(
                    'TX1502',
                    `Style ${style.label} reaches raw class consumer ${use.consumer}: a style is not a class string`,
                    use.range,
                    {
                        suggestedResolution:
                            'Pass tx.className(style) where a class string is needed, or spread {...tx.props(style)} on the element.',
                        details: { consumer: use.consumer },
                    }
                )
            const container = findings.find((item) => item.code === 'TX1504')
            if (container?.code === 'TX1504')
                diagnostics.add(
                    'TX1504',
                    `A whole ${container.origin} result reaches raw class consumer ${use.consumer}: it is a container of styles, not a style`,
                    use.range,
                    {
                        suggestedResolution:
                            'Pass one of its members, resolved with tx.className(styles.name) or {...tx.props(styles.name)}.',
                        details: { consumer: use.consumer },
                    }
                )
        }
    }

    /** The references in a value, through runtime choices and lists. */
    #leaves(value: ValueNode): ValueNode[] {
        switch (value.kind) {
            case 'list':
                return value.elements.flatMap((item) => this.#leaves(item))
            case 'when':
                return this.#leaves(value.value)
            case 'either':
                return [
                    ...this.#leaves(value.whenTrue),
                    ...this.#leaves(value.whenFalse),
                ]
            case 'fallback':
                return [
                    ...this.#leaves(value.value),
                    ...this.#leaves(value.otherwise),
                ]
            default:
                return [value]
        }
    }

    #finding(
        module: string,
        analysis: ModuleAnalysis,
        leaf: ValueNode
    ): Finding[] {
        if (leaf.kind === 'call') {
            const method = analysis.calls[leaf.call]?.method
            if (method === 'style' || method === 'compose')
                return [{ code: 'TX1502', label: `tx.${method}()` }]
            return method === 'create'
                ? [{ code: 'TX1504', origin: 'tx.create()' }]
                : []
        }
        const designation = this.#designator.designate(module, leaf)
        switch (designation.kind) {
            case 'style':
                return [{ code: 'TX1502', label: 'tx.style()' }]
            case 'member':
                return [
                    {
                        code: 'TX1502',
                        label: `"${designation.member}" of tx.create()`,
                    },
                ]
            case 'sheet':
                return [{ code: 'TX1504', origin: 'tx.create()' }]
            case 'slotContainer':
                return [{ code: 'TX1504', origin: 'tx.slotRecipe()' }]
            case 'slotMember':
                return [
                    {
                        code: 'TX1502',
                        label: `"${designation.name}" of a slot recipe`,
                    },
                ]
            case 'compose':
                return [{ code: 'TX1502', label: 'tx.compose()' }]
            case 'contractStyle':
                return [{ code: 'TX1502', label: 'contract.style()' }]
            default:
                return []
        }
    }
}
