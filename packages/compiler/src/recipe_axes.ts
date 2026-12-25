import type { RecipeConfig, RecipeSelection } from '@tailwind-x/frontend'

/**
 * A recipe's declared axes and choices (styling guide "Recipes and slots"): what a default, a compound condition and
 * a static call-site selection may select. A boolean or a number selects the choice its string names (`true`).
 */
export class RecipeAxes {
    readonly #axes: ReadonlyMap<string, ReadonlySet<string>>

    constructor(recipe: RecipeConfig) {
        this.#axes = new Map(
            recipe.axes.map((axis) => [
                axis.name.value,
                new Set(axis.choices.map((choice) => choice.name.value)),
            ])
        )
    }

    /** Why `selection` selects nothing the recipe declares (TX1006), with the range to report; `null` when it does. */
    problem(
        selection: RecipeSelection,
        owner: string
    ): {
        readonly message: string
        readonly range: RecipeSelection['range']
    } | null {
        const choices = this.#axes.get(selection.axis.value)
        if (choices === undefined)
            return {
                message: `${owner} names the axis ${selection.axis.value}, which the recipe does not declare: its axes are ${[...this.#axes.keys()].join(', ') || 'none'}.`,
                range: selection.axis.range,
            }
        if (!choices.has(String(selection.value)))
            return {
                message: `${JSON.stringify(selection.value)} is not a choice of ${selection.axis.value}: its choices are ${[...choices].join(', ')}.`,
                range: selection.range,
            }
        return null
    }
}
