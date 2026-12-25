import type {
    RecipeConfig,
    RecipeSelection,
    RecipeStyle,
    TxCall,
    ValueNode,
} from '@tailwind-x/frontend'
import type { TxErrorCode } from '@tailwind-x/model'
import type { AppliedClasses } from './applied_classes.ts'
import type { ModuleDiagnostics } from './diagnostics.ts'
import type { LinkedValue, ModuleLinker } from './module_linker.ts'
import { RecipeAxes } from './recipe_axes.ts'
import { joined } from './recipe_configuration.ts'
import {
    type Edit,
    type EditPart,
    handleLiteral,
    RUNTIME_MODULES,
} from './residual.ts'
import { refusedAt } from './unknown_member.ts'

export type RecipeCall = TxCall & { readonly method: 'recipe' | 'slotRecipe' }

/**
 * A `tx.recipe` / `tx.slotRecipe` declaration (styling guide "Recipes and slots") becomes the runtime recipe over its
 * styles: `createRecipe({...})` of `@tailwind-x/runtime/recipe` (I13), marked pure so an unused recipe drops out of a
 * bundle. Inline styles become handle literals; references and runtime values are kept as written. The resolution order is the
 * runtime's own: base, axes in declaration order, compounds in declaration order, then the caller's styles. A value
 * that is no style, and a default or compound that names no declared axis or choice, is reported here.
 */
export class RecipeCompiler {
    readonly #module: string
    readonly #linker: ModuleLinker
    readonly #diagnostics: ModuleDiagnostics
    readonly #applied: AppliedClasses

    constructor(
        module: string,
        linker: ModuleLinker,
        diagnostics: ModuleDiagnostics,
        applied: AppliedClasses
    ) {
        this.#module = module
        this.#linker = linker
        this.#diagnostics = diagnostics
        this.#applied = applied
    }

    compile(call: RecipeCall): Edit {
        const recipe = call.recipe
        const factory =
            call.method === 'recipe' ? 'createRecipe' : 'createSlotRecipe'
        const head = `/* @__PURE__ */ ${RUNTIME_MODULES.recipe.local}.${factory}(`
        if (recipe === null) return { range: call.range, parts: [`${head}{})`] }
        this.#checkSelections(recipe)
        const configuration = this.#linker.recipeConfiguration(
            this.#module,
            call
        )
        if (configuration !== null)
            return {
                range: call.range,
                parts: [
                    head,
                    ...configuration.parts(
                        (handle) => this.#applied.note(handle.bundles),
                        ({ node, linked }) => this.#linked(node, linked)
                    ),
                    ')',
                ],
            }
        const fields: EditPart[][] = []
        if (recipe.slots !== null)
            fields.push([
                `"slots":${JSON.stringify(recipe.slots.map((slot) => slot.value))}`,
            ])
        if (recipe.base.length > 0)
            fields.push(['"base":', ...this.#part(recipe.base)])
        if (recipe.axes.length > 0)
            fields.push([
                '"variants":{',
                ...joined(
                    recipe.axes.map((axis) => [
                        `${JSON.stringify(axis.name.value)}:{`,
                        ...joined(
                            axis.choices.map((choice) => [
                                `${JSON.stringify(choice.name.value)}:`,
                                ...this.#part(choice.styles),
                            ])
                        ),
                        '}',
                    ])
                ),
                '}',
            ])
        if (recipe.defaults.length > 0)
            fields.push([
                `"defaultVariants":${selectionLiteral(recipe.defaults)}`,
            ])
        if (recipe.compounds.length > 0)
            fields.push([
                '"compoundVariants":[',
                ...joined(
                    recipe.compounds.map((compound) => [
                        `{"when":${selectionLiteral(compound.when)},"use":`,
                        ...this.#part(compound.styles),
                        '}',
                    ])
                ),
                ']',
            ])
        return {
            range: call.range,
            parts: [head, '{', ...joined(fields), '})'],
        }
    }

    /** A slot recipe part maps each named slot to its style. */
    #part(styles: readonly RecipeStyle[]): EditPart[] {
        return [
            '{',
            ...joined(
                styles.map((style) => [
                    `${JSON.stringify(style.slot!.value)}:`,
                    ...this.#style(style),
                ])
            ),
            '}',
        ]
    }

    #style(style: RecipeStyle): EditPart[] {
        return this.#linked(
            style.value,
            this.#linker.resolve(this.#module, style.value)
        )
    }

    #linked(node: ValueNode, value: LinkedValue): EditPart[] {
        const problem = refusal(value)
        if (problem === null) {
            if (value.kind === 'handle') {
                this.#applied.note(value.bundles)
                return node.kind === 'call'
                    ? [handleLiteral(value.bundles)]
                    : [{ copy: node.range }]
            }
            if (value.kind === 'empty') return ['{}']
            return [{ copy: node.range }]
        }
        const { range, fields } = refusedAt(
            this.#module,
            value.kind === 'invalid' ? value.unknown : undefined,
            node.range
        )
        this.#diagnostics.add(problem.code, problem.message, range, fields)
        return ['{}']
    }

    /** Defaults and compound conditions select declared axes and choices (a boolean selects `true` / `false`). */
    #checkSelections(recipe: RecipeConfig): void {
        const axes = new RecipeAxes(recipe)
        const check = (selection: RecipeSelection, owner: string) => {
            const problem = axes.problem(selection, owner)
            if (problem !== null)
                this.#diagnostics.add('TX1006', problem.message, problem.range)
        }
        for (const selection of recipe.defaults)
            check(selection, 'defaultVariants')
        for (const compound of recipe.compounds)
            for (const selection of compound.when)
                check(selection, 'A compound')
    }
}

/** Why a value is no style of a recipe, or `null` when it is one (a handle, nothing, or a runtime value). */
function refusal(
    value: LinkedValue
): { readonly code: TxErrorCode; readonly message: string } | null {
    switch (value.kind) {
        case 'handle':
        case 'empty':
        case 'runtime':
        case 'runtimeHandle':
        case 'foreign':
            return null
        case 'container':
            return {
                code: 'TX1504',
                message: `This is a whole ${value.origin} result, not a style: pass one of its members.`,
            }
        case 'invalid':
            return {
                code: value.code,
                message: `Not a style: ${value.reason}.`,
            }
        default:
            return {
                code: 'TX1006',
                message: `A recipe takes styles: a declared handle or an inline tx.style({...}), not a ${value.kind}.`,
            }
    }
}

/** `{"tone":"primary","full":false}`: each selection's literal as written. */
const selectionLiteral = (selections: readonly RecipeSelection[]): string =>
    `{${selections
        .map(
            (selection) =>
                `${JSON.stringify(selection.axis.value)}:${JSON.stringify(selection.value)}`
        )
        .join(',')}}`
