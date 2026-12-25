/** The `tx` authoring API and its `tx.css` helpers, typed against an entry's schema. */
import type {
    ActiveProjectOrigin,
    TxThemeMode,
    TxEntry,
    TxResolvedProps,
    TxSchema,
    __tx_types_missing__run_tx_prepare__Schema,
} from './project.ts'
import type {
    TxRecipe,
    TxRecipeConfig,
    TxRecipeVariants,
    TxSlotRecipe,
    TxSlotRecipeConfig,
    TxSlotRecipeVariants,
} from './recipes.ts'
import type {
    NormalizeStyleContractPolicy,
    ProjectStyleInput,
    ProjectStyleNode,
    StaticNonEmptyLiteral,
    TxAnyCertifiedStyle,
    TxComposableInput,
    TxContractInput,
    TxNoExtraConfigKeys,
    TxPackageTokenShape,
    TxPrepared,
    TxPreparedKey,
    TxResolvableInput,
    TxStyleContract,
    TxStyleContractConfig,
    TxStyleContractConfigKeys,
    TxThemeNamespaceKeys,
    __tx_types_missing__run_tx_prepare__StyleNode,
} from './styles.ts'
import type {
    TxAnimationResource,
    TxCompleteThemeValues,
    TxConditionSegment,
    TxCssExpression,
    TxCubicBezierValue,
    TxDeepPartialTheme,
    TxMemberRef,
    TxPackageTokenContract,
    TxPackageTokenShapes,
    TxRawCandidate,
    TxRawClass,
    TxShadowValue,
    TxStyleHandle,
    TxThemeBuilder,
    TxThemeFamily,
    TxThemeOverride,
    TxTokenContract,
    TxTokenMetadata,
    TxTokenRef,
    TxTokenSlot,
    TxTokenTree,
    TxVariable,
    TxVariableName,
    TxVariableRef,
    TxVariantKey,
} from './values.ts'

export interface TxCssApi<Schema extends TxSchema, EntryId extends TxEntry> {
    /** One class as written, checked at build like a class string under the key it is written in. */
    raw<const Candidate extends string>(
        candidate: Candidate & TxRawClass<Candidate>
    ): TxRawCandidate<Candidate, EntryId>
    cssValue(
        strings: TemplateStringsArray,
        ...references: readonly TxTokenRef<string, string, EntryId>[]
    ): TxCssExpression<EntryId>
    shadow(layers: readonly string[]): TxShadowValue
    cubicBezier(
        x1: number,
        y1: number,
        x2: number,
        y2: number
    ): TxCubicBezierValue
    animation(resource: {
        readonly value: string
        readonly keyframes: Readonly<
            Record<string, Readonly<Record<string, string | number>>>
        >
    }): TxAnimationResource
    /**
     * A CSS variable `--tx-<namespace>-<name>` for `key`, declared as a top-level const. The key is one whose utility
     * root takes a variable (`DynamicKeys`, from the same probes the compiler reads).
     */
    variable<
        Key extends TxPreparedKey<Schema, Schema['DynamicKeys'] & string>,
        const Name extends string,
    >(
        key: TxPrepared<Schema, Key>,
        options: { readonly name: Name & TxVariableName<Name> }
    ): TxVariable<Key, EntryId>
}

export interface TxApi<Schema extends TxSchema, EntryId extends TxEntry> {
    create<const Name extends string>(
        sheet: Readonly<Record<Name, ProjectStyleInput<Schema, EntryId>>>
    ): Readonly<Record<Name, TxStyleHandle<EntryId>>>
    /**
     * One style. Each key is a CSS property and holds the classes that set
     * it; a class that sets several properties goes under its lead property.
     *
     * Merge rule: last write wins, class by class (keys-and-merging §1). A later
     * write of a key replaces it whole, at the same path: its variants, and a
     * target other than the element. A later class also removes an earlier
     * class, in any key, that sets one of its CSS properties or helper
     * variables, unless it only narrows that class: then both stay and the
     * later class wins what it sets. A class is never split: an earlier class
     * that cannot keep all it sets is removed whole.
     */
    // The check is inline: an alias layer here costs the reference consumer
    // three types (architecture I14).
    style(
        node: Schema extends __tx_types_missing__run_tx_prepare__Schema
            ? __tx_types_missing__run_tx_prepare__StyleNode<Schema, EntryId>
            : ProjectStyleNode<Schema, EntryId>
    ): TxStyleHandle<EntryId>
    condition<const Segment extends string>(
        segment: Segment & TxConditionSegment<Segment>
    ): TxVariantKey<Segment, EntryId>
    member<
        const Member extends string,
        const Value extends
            | TxTokenRef<string, string, EntryId>
            | TxVariableRef<string, EntryId>,
    >(
        property: Member,
        value: Value
    ): TxMemberRef<Member, Value>
    token(metadata?: TxTokenMetadata): TxTokenSlot
    defineTokens<const Shape extends Readonly<Record<string, TxTokenTree>>>(
        shape: Shape & TxThemeNamespaceKeys<Schema, Shape>
    ): TxTokenContract<Shape, EntryId>
    createTheme<
        const Contract extends TxTokenContract<
            Readonly<Record<string, TxTokenTree>>,
            EntryId
        >,
    >(
        contract: Contract,
        values: TxPrepared<
            Schema,
            | TxCompleteThemeValues<Contract, EntryId, Schema>
            | TxThemeBuilder<Contract, Schema, EntryId>
        >,
        options?: {
            readonly defaultMode?: TxThemeMode
            readonly root?: boolean
        }
    ): TxThemeFamily<Contract, EntryId>
    createThemeOverride<
        const Family extends TxThemeFamily<TxTokenContract, EntryId>,
    >(
        family: Family,
        values: TxPrepared<
            Schema,
            TxDeepPartialTheme<
                TxCompleteThemeValues<
                    Family extends TxThemeFamily<infer Contract, EntryId>
                        ? Contract
                        : never,
                    EntryId,
                    Schema
                >
            >
        >
    ): TxThemeOverride<Family, EntryId>
    createThemeOverride<
        const Contract extends TxPackageTokenContract<
            Readonly<Record<string, TxTokenTree>>,
            EntryId
        >,
    >(
        contract: Contract,
        values: TxPrepared<
            Schema,
            TxDeepPartialTheme<TxCompleteThemeValues<Contract, EntryId, Schema>>
        >
    ): TxThemeOverride<TxThemeFamily<Contract, EntryId>, EntryId>
    packageTokens<
        const Package extends TxPreparedKey<
            Schema,
            keyof TxPackageTokenShapes<Schema> & string
        >,
        const Name extends TxPreparedKey<
            Schema,
            keyof TxPackageTokenShapes<Schema>[Package &
                keyof TxPackageTokenShapes<Schema>] &
                string
        >,
    >(
        specifier: TxPrepared<Schema, Package>,
        name: TxPrepared<Schema, Name>
    ): TxPackageTokenContract<
        TxPackageTokenShape<Schema, Package, Name>,
        EntryId
    >
    readonly css: TxCssApi<Schema, EntryId>
    /**
     * A composition of one Style Contract's values (with `false`, `null`,
     * `undefined` and nested arrays) is a value of that contract; any other
     * composition is a plain handle of the entry.
     */
    compose<Certified extends TxStyleHandle<EntryId> & TxAnyCertifiedStyle>(
        ...inputs: readonly TxContractInput<Certified>[]
    ): Certified
    compose(
        ...inputs: readonly TxComposableInput<EntryId>[]
    ): TxStyleHandle<EntryId>
    props(...inputs: readonly TxResolvableInput<EntryId>[]): TxResolvedProps
    className(...inputs: readonly TxComposableInput<EntryId>[]): string
    /** A recipe; `variants` may be left out (`tx.recipe({ base })`): it has no axes then. */
    recipe<const Variants extends TxRecipeVariants<EntryId> = {}>(
        config: TxRecipeConfig<EntryId, Variants>
    ): TxRecipe<EntryId, Variants>
    slotRecipe<
        const Slots extends readonly [string, ...string[]],
        const Variants extends TxSlotRecipeVariants<EntryId, Slots[number]> =
            {},
    >(
        config: TxSlotRecipeConfig<EntryId, Slots, Variants>
    ): TxSlotRecipe<EntryId, Slots, Variants>
    defineStyleContract<
        const Name extends string,
        const Config extends TxStyleContractConfig<Schema>,
    >(
        name: StaticNonEmptyLiteral<Name>,
        config: TxPrepared<
            Schema,
            Config & TxNoExtraConfigKeys<Config, TxStyleContractConfigKeys>
        >
    ): TxStyleContract<
        Schema,
        EntryId,
        Name,
        NormalizeStyleContractPolicy<Config>,
        ActiveProjectOrigin
    >
}
