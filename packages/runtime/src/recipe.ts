import {
    compose,
    type ResidualStyleHandle,
    type ResidualStyleInput,
} from './merge.ts'

/** `{}` written as a recipe choice: the choice adds no style. */
export type ResidualEmptyChoice = { readonly [key: string]: never }

export interface ResidualRecipeConfig {
    readonly base?: ResidualStyleInput
    readonly defaultVariants?: Readonly<Record<string, unknown>>
    /** A choice written as `{}` adds no style. */
    readonly variants?: Readonly<
        Record<
            string,
            Readonly<Record<string, ResidualStyleInput | ResidualEmptyChoice>>
        >
    >
    readonly compoundVariants?: readonly {
        readonly when: Readonly<Record<string, unknown>>
        readonly use: ResidualStyleInput
    }[]
}

export interface ResidualSlotRecipeConfig<Slot extends string = string> {
    readonly slots: readonly Slot[]
    readonly base?: Readonly<Partial<Record<Slot, ResidualStyleInput>>>
    readonly defaultVariants?: Readonly<Record<string, unknown>>
    readonly variants?: Readonly<
        Record<
            string,
            Readonly<
                Record<
                    string,
                    Readonly<Partial<Record<Slot, ResidualStyleInput>>>
                >
            >
        >
    >
    readonly compoundVariants?: readonly {
        readonly when: Readonly<Record<string, unknown>>
        readonly use: Readonly<Partial<Record<Slot, ResidualStyleInput>>>
    }[]
}

const own = <R extends Record<string, unknown>, K extends keyof R & string>(
    record: R | undefined,
    key: K
): R[K] | undefined =>
    record && Object.hasOwn(record, key) ? record[key] : undefined

/**
 * The selection over the defaults. An axis passed as `undefined` keeps its
 * default, so a wrapper forwarding an omitted optional prop
 * (`button({ intent })`) selects what calling without it selects.
 */
function resolveSelection(
    defaults: Readonly<Record<string, unknown>> | undefined,
    selection: Readonly<Record<string, unknown>>
): ReadonlyMap<string, unknown> {
    const resolved = new Map<string, unknown>(Object.entries(defaults ?? {}))
    for (const [axis, value] of Object.entries(selection))
        if (value !== undefined) resolved.set(axis, value)
    return resolved
}

const matches = (
    when: Readonly<Record<string, unknown>>,
    resolved: ReadonlyMap<string, unknown>
): boolean =>
    Object.entries(when).every(([axis, value]) => resolved.get(axis) === value)

interface RecipeLayers<T> {
    readonly base?: T
    readonly defaultVariants?: Readonly<Record<string, unknown>>
    readonly variants?: Readonly<Record<string, Readonly<Record<string, T>>>>
    readonly compoundVariants?: readonly {
        readonly when: Readonly<Record<string, unknown>>
        readonly use: T
    }[]
}

function collectLayers<T>(
    config: RecipeLayers<T>,
    selection: Readonly<Record<string, unknown>>
): (T | undefined)[] {
    const resolved = resolveSelection(config.defaultVariants, selection)
    const layers: (T | undefined)[] = [config.base]
    for (const [axis, choices] of Object.entries(config.variants ?? {})) {
        const key = resolved.get(axis)
        if (key !== undefined) layers.push(own(choices, String(key)))
    }
    for (const compound of config.compoundVariants ?? [])
        if (matches(compound.when, resolved)) layers.push(compound.use)
    return layers
}

// A recipe call composes base, the selected choices, the matching compounds
// and the caller's styles, in that order. What is not selected, and a `{}`
// choice, adds nothing: `compose` skips it.

export function createRecipe(
    config: ResidualRecipeConfig
): (
    selection?: Readonly<Record<string, unknown>>,
    ...caller: readonly ResidualStyleInput[]
) => ResidualStyleHandle {
    return (selection = {}, ...caller) =>
        compose(
            ...(collectLayers(config, selection) as ResidualStyleInput[]),
            ...caller
        )
}

export function createSlotRecipe<const Slot extends string>(
    config: ResidualSlotRecipeConfig<Slot>
): (
    selection?: Readonly<Record<string, unknown>>,
    caller?: Readonly<Partial<Record<Slot, ResidualStyleInput>>>
) => Readonly<Record<Slot, ResidualStyleHandle>> {
    return (
        selection = {},
        caller = {} as Readonly<Partial<Record<Slot, ResidualStyleInput>>>
    ) => {
        const layers = collectLayers(config, selection)
        return Object.fromEntries(
            config.slots.map((slot) => [
                slot,
                compose(
                    ...layers.map((layer) => own(layer, slot)),
                    own(caller, slot)
                ),
            ])
        ) as Record<Slot, ResidualStyleHandle>
    }
}
