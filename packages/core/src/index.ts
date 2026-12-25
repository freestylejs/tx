/**
 * The `@tailwind-x/core` root (docs/reference/public-api.md §3): the hand-written public types and the authoring `tx`
 * value. A project's own schema reaches these types through the `.tx/env.d.ts` that `tx prepare` writes; the types only
 * such generated files name are in `./internal.ts`.
 */
export { tx } from './authoring.ts'
export type { TxApi, TxCssApi } from './types/api.ts'
export type { TxThemeMode, TxResolvedProps } from './types/project.ts'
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
    TxVariable,
    TxVariableBinding,
    TxVariableRef,
    TxVariantKey,
} from './types/values.ts'
