/** Recipes and slot recipes: configs, selections and results. */
import type { TxEntry } from './project.ts'
import type { TxComposableInput, TxInferable } from './styles.ts'
import type { TxStyleHandle } from './values.ts'

/**
 * `T`, never an inference site: the selections are checked against the axes the `variants` infer, not inferred from
 * themselves. TypeScript's own `NoInfer` needs 5.4; this form works from 5.0 (I8 legs).
 */
type TxNoInfer<T> = [T][T extends unknown ? 0 : never]

/**
 * A recipe's config. `base`, each choice and each compound `use` is a declared handle or an inline `tx.style({...})`;
 * only a choice may be `{}`. Axis and choice names are written statically.
 */
export interface TxRecipeConfig<EntryId extends TxEntry, Variants> {
    readonly base?: TxComposableInput<EntryId>
    readonly variants?: Variants & TxStaticRecipeNames<Variants>
    readonly defaultVariants?: TxNoInfer<TxRecipeSelection<Variants>>
    readonly compoundVariants?: readonly {
        readonly when: TxNoInfer<TxRecipeSelection<Variants>>
        readonly use: TxComposableInput<EntryId>
    }[]
}

/**
 * `Variants` with each axis and choice whose name is not static typed `never`: a computed name widens the object to
 * an index signature, which no selection can name (TX1004).
 */
export type TxStaticRecipeNames<Variants> = {
    readonly [Axis in keyof Variants]: string extends Axis
        ? never
        : {
              readonly [Choice in keyof Variants[Axis]]: string extends Choice
                  ? never
                  : Variants[Axis][Choice]
          }
}

export type TxRecipeChoice<Key> = Key extends 'true'
    ? true
    : Key extends 'false'
      ? false
      : Key

/**
 * A recipe selection. An axis given as `undefined` keeps its default choice,
 * so a component can forward its optional props unchanged.
 */
export type TxRecipeSelection<Variants> = {
    readonly [Axis in keyof Variants]?:
        | TxRecipeChoice<keyof Variants[Axis]>
        | undefined
}

/** `{}` as a recipe choice: the choice adds no style (`false: {}`). */
export type TxEmptyRecipeChoice = {
    readonly [key: string]: never
    readonly [key: symbol]: never
}

export type TxRecipeVariants<EntryId extends TxEntry> = Readonly<
    Record<
        string,
        Readonly<
            Record<
                string,
                | TxComposableInput<EntryId>
                | TxEmptyRecipeChoice
                | null
                | undefined
            >
        >
    >
>

export interface TxRecipe<
    EntryId extends TxEntry,
    Variants,
> extends TxInferable<TxRecipeSelection<Variants>> {
    (
        selection?: TxRecipeSelection<Variants>,
        ...caller: readonly TxComposableInput<EntryId>[]
    ): TxStyleHandle<EntryId>
}

/**
 * A slot recipe's `base` or compound `use`: a style for one or more of its slots. `{}` adds nothing there and is
 * rejected (TX1006); only a choice may be `{}`.
 */
export type TxSlotParts<EntryId extends TxEntry, Slot extends string> = {
    readonly [One in Slot]: {
        readonly [Key in One]: TxComposableInput<EntryId>
    } & Readonly<Partial<Record<Slot, TxComposableInput<EntryId>>>>
}[Slot]

export interface TxSlotRecipeConfig<
    EntryId extends TxEntry,
    Slots extends readonly string[],
    Variants,
> {
    readonly slots: Slots
    readonly base?: TxSlotParts<EntryId, Slots[number]>
    readonly variants?: Variants & TxSlotRecipeNames<Variants, Slots[number]>
    readonly defaultVariants?: TxNoInfer<TxRecipeSelection<Variants>>
    readonly compoundVariants?: readonly {
        readonly when: TxNoInfer<TxRecipeSelection<Variants>>
        readonly use: TxSlotParts<EntryId, Slots[number]>
    }[]
}

/**
 * A slot recipe's `Variants` with each name that is not static, and each part key that is not a slot, typed `never`
 * (TX1004, TX1006). `Variants` is inferred, so its parts are checked against the slots here, not by excess properties.
 */
export type TxSlotRecipeNames<Variants, Slot extends string> = {
    readonly [Axis in keyof Variants]: string extends Axis
        ? never
        : {
              readonly [Choice in keyof Variants[Axis]]: string extends Choice
                  ? never
                  : {
                        readonly [
                            Key in keyof Variants[Axis][Choice]
                        ]: Key extends Slot
                            ? Variants[Axis][Choice][Key]
                            : never
                    }
          }
}

export type TxSlotRecipeVariants<
    EntryId extends TxEntry,
    Slot extends string,
> = Readonly<
    Record<
        string,
        Readonly<
            Record<
                string,
                Readonly<Partial<Record<Slot, TxComposableInput<EntryId>>>>
            >
        >
    >
>

export type TxSlotRecipeResult<
    EntryId extends TxEntry,
    Slots extends readonly string[],
> = {
    readonly [Slot in Slots[number]]: TxStyleHandle<EntryId>
}

export interface TxSlotRecipe<
    EntryId extends TxEntry,
    Slots extends readonly string[],
    Variants,
> extends TxInferable<TxRecipeSelection<Variants>> {
    (
        selection?: TxRecipeSelection<Variants>,
        caller?: Readonly<
            Partial<Record<Slots[number], TxComposableInput<EntryId>>>
        >
    ): TxSlotRecipeResult<EntryId, Slots>
}
