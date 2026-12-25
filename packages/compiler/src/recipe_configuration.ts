import type {
    RecipeConfig,
    RecipeSelection,
    RecipeStyle,
    ValueNode,
} from '@tailwind-x/frontend'
import type { ResidualStyleHandle } from '@tailwind-x/runtime/merge'
import {
    createRecipe,
    type ResidualRecipeConfig,
} from '@tailwind-x/runtime/recipe'
import type { LinkedValue } from './module_linker.ts'
import type { EditPart } from './residual.ts'

export interface DeferredRecipeValue {
    readonly node: ValueNode
    readonly linked: LinkedValue
}

type StaticRecipeInput =
    | ResidualStyleHandle
    | readonly ResidualStyleHandle[]
    | null

/** A static value retains its source as well as the handles used by the fold. */
interface StaticRecipeValue {
    readonly node: ValueNode
    readonly input: StaticRecipeInput
}

export type RecipeValue = StaticRecipeValue | DeferredRecipeValue | null

type Selection = Readonly<Record<string, RecipeSelection['value']>>

type Choice = readonly [name: string, value: RecipeValue]
type Axis = readonly [name: string, choices: readonly Choice[]]

interface OrderedRecipeConfig {
    readonly base?: RecipeValue
    // Declaration order is also evaluation order, even for integer-like names.
    readonly variants?: readonly Axis[]
    readonly defaultVariants?: Selection
    readonly compoundVariants?: readonly {
        readonly when: Selection
        readonly use: RecipeValue
    }[]
}

const isDeferred = (value: RecipeValue): value is DeferredRecipeValue =>
    value !== null && 'linked' in value

/** Called only after construction has established that all inputs are static. */
const staticInput = (value: RecipeValue): StaticRecipeInput =>
    value === null || isDeferred(value) ? null : value.input

const selection = (entries: readonly RecipeSelection[]): Selection =>
    Object.fromEntries(entries.map((entry) => [entry.axis.value, entry.value]))

/** The ordered recipe configuration shared by the literal fold and the emitted runtime call. */
export class RecipeConfiguration {
    readonly #config: OrderedRecipeConfig
    readonly #static: boolean
    #run: ReturnType<typeof createRecipe> | undefined

    constructor(
        recipe: RecipeConfig,
        resolve: (node: ValueNode) => RecipeValue
    ) {
        let allStatic = true
        const part = (styles: readonly RecipeStyle[]): RecipeValue => {
            const only = styles[0]
            const value = only ? resolve(only.value) : null
            if (isDeferred(value)) allStatic = false
            return value
        }
        this.#config = {
            ...(recipe.base.length > 0 ? { base: part(recipe.base) } : {}),
            ...(recipe.axes.length > 0
                ? {
                      variants: recipe.axes.map((axis): Axis => [
                          axis.name.value,
                          axis.choices.map((choice): Choice => [
                              choice.name.value,
                              part(choice.styles),
                          ]),
                      ]),
                  }
                : {}),
            ...(recipe.defaults.length > 0
                ? { defaultVariants: selection(recipe.defaults) }
                : {}),
            ...(recipe.compounds.length > 0
                ? {
                      compoundVariants: recipe.compounds.map((compound) => ({
                          when: selection(compound.when),
                          use: part(compound.styles),
                      })),
                  }
                : {}),
        }
        this.#static = allStatic
    }

    /** A deferred input cannot be evaluated by the compiler. */
    fold(): ReturnType<typeof createRecipe> | null {
        if (!this.#static) return null
        if (this.#run) return this.#run
        const { base, variants, defaultVariants, compoundVariants } =
            this.#config
        // The runtime object uses JavaScript property order, just as the emitted literal does.
        const config: ResidualRecipeConfig = {
            ...(base !== undefined ? { base: staticInput(base) } : {}),
            ...(variants !== undefined
                ? {
                      variants: Object.fromEntries(
                          variants.map(([name, choices]) => [
                              name,
                              Object.fromEntries(
                                  choices.map(([choice, value]) => [
                                      choice,
                                      staticInput(value),
                                  ])
                              ),
                          ])
                      ),
                  }
                : {}),
            ...(defaultVariants !== undefined ? { defaultVariants } : {}),
            ...(compoundVariants !== undefined
                ? {
                      compoundVariants: compoundVariants.map(
                          ({ when, use }) => ({
                              when,
                              use: staticInput(use),
                          })
                      ),
                  }
                : {}),
        }
        return (this.#run = createRecipe(config))
    }

    parts(
        note: (handle: ResidualStyleHandle) => void,
        defer: (value: DeferredRecipeValue) => EditPart[]
    ): EditPart[] {
        const part = (value: RecipeValue): EditPart[] => {
            if (isDeferred(value)) return defer(value)
            if (value === null) return ['null']
            const { node, input } = value
            if (input !== null) {
                if ('__txStyle' in input) note(input)
                else for (const handle of input) note(handle)
            }
            // A reference already names a lowered handle. Arrays retain their
            // original references and the edit tree lowers inline calls inside them.
            return node.kind === 'call'
                ? [JSON.stringify(input)]
                : [{ copy: node.range }]
        }
        const { base, variants, defaultVariants, compoundVariants } =
            this.#config
        const fields: EditPart[][] = []
        if (base !== undefined) fields.push(['"base":', ...part(base)])
        if (variants !== undefined)
            fields.push([
                '"variants":{',
                ...joined(
                    variants.map(([axis, choices]) => [
                        `${key(axis)}:{`,
                        ...joined(
                            choices.map(([name, value]) => [
                                `${key(name)}:`,
                                ...part(value),
                            ])
                        ),
                        '}',
                    ])
                ),
                '}',
            ])
        if (defaultVariants !== undefined)
            fields.push(['"defaultVariants":', selectionParts(defaultVariants)])
        if (compoundVariants !== undefined)
            fields.push([
                '"compoundVariants":[',
                ...joined(
                    compoundVariants.map(({ when, use }) => [
                        `{"when":${selectionParts(when)},"use":`,
                        ...part(use),
                        '}',
                    ])
                ),
                ']',
            ])
        return ['{', ...joined(fields), '}']
    }
}

/** A computed key preserves an own __proto__ property in an emitted literal. */
const key = (name: string): string =>
    name === '__proto__' ? '["__proto__"]' : JSON.stringify(name)

const selectionParts = (values: Selection): string =>
    `{${Object.entries(values)
        .map(([name, value]) => `${key(name)}:${JSON.stringify(value)}`)
        .join(',')}}`

export function joined(items: readonly (readonly EditPart[])[]): EditPart[] {
    const out: EditPart[] = []
    items.forEach((item, index) => {
        if (index > 0) out.push(',')
        out.push(...item)
    })
    return out
}
