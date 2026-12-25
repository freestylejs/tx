/**
 * The `@tailwind-x/core` root (docs/reference/public-api.md §3): the hand-written public types and the authoring `tx`
 * value. A project's own schema reaches these types through the `.tx/env.d.ts` that `tx prepare` writes.
 */
export { tx } from './authoring.ts'
export type { TxApi, TxCssApi } from './types/api.ts'
export type {
    __tx_types_missing__run_tx_prepare__,
    DefaultTxSchema,
    Project,
    ProjectEntries,
    ProjectEntry,
    ProjectSchema,
    TxThemeMode,
    TxEntrySlot,
    TxResolvedProps,
    TxSchema,
} from './types/project.ts'
export type {
    TxEmptyRecipeChoice,
    TxRecipe,
    TxRecipeChoice,
    TxRecipeConfig,
    TxRecipeSelection,
    TxRecipeVariants,
    TxSlotRecipe,
    TxSlotRecipeConfig,
    TxSlotRecipeResult,
    TxSlotRecipeVariants,
} from './types/recipes.ts'
export type {
    NormalizeStyleContractPolicy,
    ProjectStyleNode,
    StaticNonEmptyLiteral,
    TxComposableInput,
    TxInferable,
    TxResolvableInput,
    TxStyleContract,
    TxStyleContractConfig,
} from './types/styles.ts'
export type {
    TxAnimationResource,
    TxCompleteThemeValues,
    TxContractShape,
    TxCssExpression,
    TxCubicBezierValue,
    TxFontFamilyValue,
    TxMemberRef,
    TxNativeRef,
    TxOneOrMany,
    TxPackageTokenContract,
    TxPackageTokenShapes,
    TxRawCandidate,
    TxShadowValue,
    TxStyleHandle,
    TxTextValue,
    TxThemeBuilder,
    TxThemeFamily,
    TxThemeOverride,
    TxTokenContract,
    TxTokenMetadata,
    TxTokenRef,
    TxTokenReferences,
    TxTokenSlot,
    TxTokenTree,
    TxVariable,
    TxVariableBinding,
    TxVariableRef,
    TxVariantKey,
} from './types/values.ts'
