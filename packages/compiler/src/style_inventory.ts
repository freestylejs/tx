import type { ModuleAnalysis, Range } from '@tailwind-x/frontend'
import type { ResidualStyleHandle } from '@tailwind-x/runtime/merge'
import type { LinkedValue, ModuleLinker } from './module_linker.ts'

/** A named, statically resolved style, using exactly the handle the residual emitter uses. */
export interface CompiledStyle {
    readonly name: string
    readonly range: Range
    readonly handle: ResidualStyleHandle
    readonly classes: readonly string[]
}

/** Build-only inspection of resolved declarations; empty handles are values too. */
export class StyleInventory {
    readonly #linker: ModuleLinker

    constructor(linker: ModuleLinker) {
        this.#linker = linker
    }

    of(module: string, analysis: ModuleAnalysis): CompiledStyle[] {
        const styles: CompiledStyle[] = []
        const add = (name: string, range: Range, value: LinkedValue) => {
            if (value.kind !== 'handle') return
            styles.push({
                name,
                range,
                handle: { __txStyle: 1, bundles: value.bundles },
                classes: [
                    ...new Set(
                        value.bundles.flatMap((bundle) =>
                            bundle[1].map((item) => item[0])
                        )
                    ),
                ],
            })
        }
        for (const call of analysis.calls) {
            if (
                call.declaration === null ||
                !['style', 'create', 'contractStyle', 'compose'].includes(
                    call.method
                )
            )
                continue
            const value = this.#linker.resolve(module, {
                kind: 'call',
                call: call.id,
                range: call.range,
            })
            if (value.kind === 'container')
                for (const [member, handle] of value.members)
                    add(`${call.declaration}.${member}`, call.range, handle)
            else add(call.declaration, call.range, value)
        }
        return styles
    }
}
