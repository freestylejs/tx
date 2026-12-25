import path from 'node:path'
import type { DiagnosticLocation, TxDiagnostic } from '@tailwind-x/model'
import type { Designator } from '../designator.ts'
import type { Family } from './family_projection.ts'

/** An entry's `theme` setting (configuration reference, entry fields) and where the config writes it. */
export interface ThemeLocator {
    /** `module#export`, the module relative to the project root (`./src/design.theme.ts#appTheme`). */
    readonly text: string
    readonly location: DiagnosticLocation
}

/**
 * The root Theme Family an entry's `theme` locator names: the module must be one of the entry's compiled sources and
 * the export a Theme Family (`tx.createTheme()`) of it, a re-export included. The named family is the root, and every
 * other local family is not, whatever its `root` option says. A locator that names none is TX0001 at the config's
 * `theme` key, and the election runs as without one.
 */
export class RootLocator {
    readonly #locator: ThemeLocator
    readonly #entry: string
    readonly #root: string
    readonly #modules: ReadonlySet<string>
    readonly #designator: Designator

    constructor(input: {
        readonly locator: ThemeLocator
        readonly entry: string
        readonly root: string
        readonly modules: ReadonlySet<string>
        readonly designator: Designator
    }) {
        this.#locator = input.locator
        this.#entry = input.entry
        this.#root = input.root
        this.#modules = input.modules
        this.#designator = input.designator
    }

    /** The local families with the located one as the only root, or why the locator names no family of the entry. */
    elect(
        local: readonly Family[]
    ): { families: readonly Family[] } | { problem: TxDiagnostic } {
        const text = this.#locator.text
        const hash = text.lastIndexOf('#')
        const name = text.slice(hash + 1)
        if (hash <= 0 || name === '')
            return this.#problem(
                `theme "${text}" is not module#export: name the module and the export of its root Theme Family.`
            )
        const module = path.resolve(this.#root, text.slice(0, hash))
        const shown = path.relative(this.#root, module)
        if (!this.#modules.has(module))
            return this.#problem(
                `theme "${text}": ${shown} is not a source of entry ${this.#entry}.`
            )
        const target = this.#designator.exported(module, name)
        const located =
            target.kind === 'theme'
                ? local.find(
                      (family) =>
                          family.module === target.module &&
                          family.call.id === target.call.id
                  )
                : undefined
        if (located === undefined)
            return this.#problem(
                target.kind === 'invalid'
                    ? `theme "${text}": ${shown} does not export "${name}".`
                    : `theme "${text}": "${name}" of ${shown} is not a Theme Family of entry ${this.#entry} (tx.createTheme()).`
            )
        return {
            families: local.map((family) => ({
                ...family,
                root: family === located,
            })),
        }
    }

    #problem(message: string): { problem: TxDiagnostic } {
        return {
            problem: {
                code: 'TX0001',
                message,
                entryId: this.#entry,
                location: this.#locator.location,
                suggestedResolution:
                    'Set theme to "<module relative to the project root>#<export>" of a tx.createTheme() the entry compiles, or remove it and pass { root: false } on the families that are not the root.',
            },
        }
    }
}
