import type { TxCall, ValueNode } from '@tailwind-x/frontend'
import type { TxErrorCode } from '@tailwind-x/model'
import type {
    MergeAssignment,
    ResidualStyleHandle,
} from '@tailwind-x/runtime/merge'
import { mergeNoting } from './merge_notes.ts'
import {
    RecipeConfiguration,
    type RecipeValue,
} from './recipe_configuration.ts'
import type { Designation, Designator } from './designator.ts'
import type { UnknownMember } from './unknown_member.ts'

/**
 * What a static reference names once modules are linked and its handles built
 * (architecture §5). A handle's bundles are built on first use and memoized per call.
 */
export type LinkedValue =
    | { readonly kind: 'handle'; readonly bundles: readonly MergeAssignment[] }
    | { readonly kind: 'runtimeHandle' }
    | {
          readonly kind: 'container'
          readonly origin: 'tx.create()' | 'tx.slotRecipe()'
          readonly members: ReadonlyMap<string, LinkedValue>
      }
    | { readonly kind: 'namespace'; readonly module: string }
    /** A `tx.css.variable()`: its residual binds values (`.set`). */
    | {
          readonly kind: 'variable'
          readonly module: string
          readonly call: TxCall & { method: 'variable' }
      }
    /** A Style Contract: its values are built with `contract.style({...})`; it is never a style itself. */
    | {
          readonly kind: 'contract'
          readonly module: string
          readonly call: TxCall & { method: 'defineStyleContract' }
      }
    /** A `tx.recipe()` / `tx.slotRecipe()`: called with a selection, never a style itself. */
    | {
          readonly kind: 'recipe'
          readonly module: string
          readonly call: TxCall & { method: 'recipe' | 'slotRecipe' }
      }
    /** A Token Contract, one of its groups or tokens, a Theme Family or a Theme Override: never a style. */
    | Extract<
          Designation,
          {
              readonly kind:
                  | 'tokens'
                  | 'tokenGroup'
                  | 'token'
                  | 'theme'
                  | 'override'
          }
      >
    /** A value of another entry's module, passed on at run time. */
    | { readonly kind: 'foreign'; readonly module: string }
    | { readonly kind: 'empty' }
    /** A runtime value: an unknown import, a parameter, anything the frontend kept as source text. */
    | { readonly kind: 'runtime' }
    /** Not a static TX value: the diagnostic's code and reason. */
    | {
          readonly kind: 'invalid'
          readonly code: TxErrorCode
          readonly reason: string
          /** The member read that names nothing, when that is why. */
          readonly unknown?: UnknownMember
      }

/** Builds a `tx.style` call's or a `tx.create` member's bundles. */
export interface HandleSource {
    styleBundles(
        module: string,
        call: TxCall & { method: 'style' }
    ): readonly MergeAssignment[]
    memberBundles(
        module: string,
        call: TxCall & { method: 'create' },
        member: string
    ): readonly MergeAssignment[]
    /** A contract style's bundles, each class admitted by the contract's keys (keys-and-merging §6). */
    contractStyleBundles(
        module: string,
        call: TxCall & { method: 'contractStyle' },
        contract: TxCall & { method: 'defineStyleContract' }
    ): readonly MergeAssignment[]
}

export class ModuleLinker {
    readonly #designator: Designator
    readonly #handles: HandleSource
    readonly #memo = new Map<string, LinkedValue>()
    readonly #recipes = new Map<string, RecipeConfiguration>()

    constructor(designator: Designator, handles: HandleSource) {
        this.#designator = designator
        this.#handles = handles
    }

    /** The value a node of `module` names, its handles built. */
    resolve(module: string, node: ValueNode): LinkedValue {
        return this.#built(this.#designator.designate(module, node))
    }

    #built(designation: Designation): LinkedValue {
        switch (designation.kind) {
            case 'style':
                return this.#memoized(
                    `${designation.module}\u0000${designation.call.id}`,
                    () => ({
                        kind: 'handle',
                        bundles: this.#handles.styleBundles(
                            designation.module,
                            designation.call
                        ),
                    })
                )
            case 'member':
                return this.#member(
                    designation.module,
                    designation.call,
                    designation.member
                )
            case 'sheet':
                return {
                    kind: 'container',
                    origin: 'tx.create()',
                    members: new Map(
                        designation.call.members.map((entry) => [
                            entry.name,
                            this.#member(
                                designation.module,
                                designation.call,
                                entry.name
                            ),
                        ])
                    ),
                }
            case 'condition':
                return {
                    kind: 'invalid',
                    code: 'TX1006',
                    reason: 'a tx.condition() is a variant key of a style object, [cond]: { … }, not a style',
                }
            case 'variableRef':
                return {
                    kind: 'invalid',
                    code: 'TX1006',
                    reason: 'variable.ref is read by a style under a key; tx.props() binds a value with variable.set(value)',
                }
            case 'invocation':
                return this.#invoked(designation)
            case 'slotContainer':
                return {
                    kind: 'container',
                    origin: 'tx.slotRecipe()',
                    members: new Map(
                        designation.slots.map((name) => [
                            name,
                            { kind: 'runtimeHandle' },
                        ])
                    ),
                }
            case 'slotMember':
                return { kind: 'runtimeHandle' }
            case 'contractStyle':
                return this.#memoized(
                    `${designation.module}\u0000${designation.call.id}`,
                    () => ({
                        kind: 'handle',
                        bundles: this.#handles.contractStyleBundles(
                            designation.module,
                            designation.call,
                            designation.contract.call
                        ),
                    })
                )
            case 'compose':
                return this.#memoized(
                    `${designation.module}\u0000${designation.call.id}`,
                    () => this.#composed(designation.module, designation.call)
                )
            default:
                return designation
        }
    }

    /**
     * A module-scope `tx.compose(...)`: exactly the runtime's compose of its handles when every argument is a handle,
     * an empty value or a list of them; a runtime value otherwise (its residual composes at run time). Its arguments'
     * problems are reported where the call is compiled.
     */
    #composed(
        module: string,
        call: TxCall & { method: 'compose' }
    ): LinkedValue {
        const handles = this.#staticHandles(module, call.args)
        if (handles === null) return { kind: 'runtime' }
        if (handles.length === 0) return { kind: 'handle', bundles: [] }
        if (handles.length === 1)
            return { kind: 'handle', bundles: handles[0]!.bundles }
        const flat: MergeAssignment[] = []
        for (const handle of handles)
            for (const assignment of handle.bundles) flat.push(assignment)
        return { kind: 'handle', bundles: mergeNoting(flat).merged }
    }

    /**
     * `recipe(selection, ...styles)`: exactly what the runtime recipe returns, when the recipe is a plain one whose
     * styles are all static and the call's styles are static; a runtime value otherwise.
     */
    #invoked(
        designation: Designation & { readonly kind: 'invocation' }
    ): LinkedValue {
        if (designation.node.selection === null) return { kind: 'runtime' }
        const run =
            this.recipeConfiguration(
                designation.recipe.module,
                designation.recipe.call
            )?.fold() ?? null
        if (run === null) return { kind: 'runtime' }
        const caller = this.#staticHandles(
            designation.module,
            designation.node.args
        )
        if (caller === null) return { kind: 'runtime' }
        const selection = Object.fromEntries(
            designation.node.selection.map((entry) => [
                entry.axis.value,
                entry.value,
            ])
        )
        return { kind: 'handle', bundles: run(selection, ...caller).bundles }
    }

    /** The same complete plain-recipe configuration serves folding and emission. */
    recipeConfiguration(
        module: string,
        call: TxCall & { method: 'recipe' | 'slotRecipe' }
    ): RecipeConfiguration | null {
        if (call.method !== 'recipe' || call.recipe === null) return null
        const key = `${module}\u0000${call.id}`
        const known = this.#recipes.get(key)
        if (known) return known
        const configuration = new RecipeConfiguration(call.recipe, (node) =>
            this.#recipeValue(module, node)
        )
        this.#recipes.set(key, configuration)
        return configuration
    }

    #recipeValue(module: string, node: ValueNode): RecipeValue {
        if (node.kind === 'list') {
            const handles = this.#staticHandles(module, node.elements)
            if (handles !== null) return { node, input: handles }
            // Keep a dynamic array as written, including spreads and evaluation order.
            return { node, linked: { kind: 'runtime' } }
        }
        const linked = this.resolve(module, node)
        if (linked.kind === 'handle')
            return { node, input: { __txStyle: 1, bundles: linked.bundles } }
        if (linked.kind === 'empty') return { node, input: null }
        return { node, linked }
    }

    /** The handles of static values (a list flattened, nothing for an empty value), or `null` when one is not static. */
    #staticHandles(
        module: string,
        nodes: readonly ValueNode[]
    ): ResidualStyleHandle[] | null {
        const handles: ResidualStyleHandle[] = []
        const take = (node: ValueNode): boolean => {
            if (node.kind === 'list') return node.elements.every(take)
            const value = this.resolve(module, node)
            if (value.kind === 'empty') return true
            if (value.kind !== 'handle') return false
            handles.push({ __txStyle: 1, bundles: value.bundles })
            return true
        }
        return nodes.every(take) ? handles : null
    }

    #member(
        module: string,
        call: TxCall & { method: 'create' },
        member: string
    ): LinkedValue {
        return this.#memoized(
            `${module}\u0000${call.id}\u0000${member}`,
            () => ({
                kind: 'handle',
                bundles: this.#handles.memberBundles(module, call, member),
            })
        )
    }

    #memoized(key: string, build: () => LinkedValue): LinkedValue {
        let value = this.#memo.get(key)
        if (!value) {
            // A value that reaches itself (`const c = tx.compose(c)`) is a cycle while it is being built.
            this.#memo.set(key, {
                kind: 'invalid',
                code: 'TX1005',
                reason: 'the value refers to itself',
            })
            value = build()
            this.#memo.set(key, value)
        }
        return value
    }
}
