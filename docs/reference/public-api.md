# Public API reference

## 1. Scope

This page lists the public surface of `@tailwind-x/core` and `@tailwind-x/runtime`: every subpath, export and member. What
it does not list is internal and may change in any release. Tests compare the lists below with the built packages.

The ordinary application dependency is `@tailwind-x/core`, with `@tailwind-x/runtime` for the code it transforms. These are the only published packages; integrations use the subpaths below. `tailwindcss` and `@tailwindcss/oxide` 4.x are required peer dependencies of `@tailwind-x/core`; `vite`, `webpack`, `next` and `eslint` are optional ones.

## 2. Package entry points

The `@tailwind-x/core` subpaths are:

<!-- tailwind-x-package-subpaths:start -->
- `.`
- `./config`
- `./diagnostics.schema.json`
- `./entries/*`
- `./eslint`
- `./internal`
- `./next`
- `./postcss`
- `./session`
- `./vite`
- `./webpack`
<!-- tailwind-x-package-subpaths:end -->

## 3. Root module exports

The `@tailwind-x/core` root declares these 45 symbols:

<!-- tailwind-x-module-exports:start -->
- `TxAnimationResource`
- `TxApi`
- `TxCompleteThemeValues`
- `TxComposableInput`
- `TxContractShape`
- `TxCssApi`
- `TxCssExpression`
- `TxCubicBezierValue`
- `TxEmptyRecipeChoice`
- `TxFontFamilyValue`
- `TxInferable`
- `TxMemberRef`
- `TxNativeRef`
- `TxOneOrMany`
- `TxPackageTokenContract`
- `TxRawCandidate`
- `TxRecipe`
- `TxRecipeChoice`
- `TxRecipeConfig`
- `TxRecipeSelection`
- `TxRecipeVariants`
- `TxResolvableInput`
- `TxResolvedProps`
- `TxShadowValue`
- `TxSlotRecipe`
- `TxSlotRecipeConfig`
- `TxSlotRecipeResult`
- `TxSlotRecipeVariants`
- `TxStyleContract`
- `TxStyleContractConfig`
- `TxStyleHandle`
- `TxTextValue`
- `TxThemeBuilder`
- `TxThemeFamily`
- `TxThemeMode`
- `TxThemeOverride`
- `TxTokenContract`
- `TxTokenMetadata`
- `TxTokenRef`
- `TxTokenReferences`
- `TxVariable`
- `TxVariableBinding`
- `TxVariableRef`
- `TxVariantKey`
- `tx`
<!-- tailwind-x-module-exports:end -->

The executable root module exports exactly one runtime value:

<!-- tailwind-x-runtime-exports:start -->
- `tx`
<!-- tailwind-x-runtime-exports:end -->

Declarations only the generated `.tx/` files and emitted library declarations name, such as `ProjectEntry`, are in [`@tailwind-x/core/internal`](#115-tailwind-xcoreinternal), not here.

Types, interfaces and namespaces exist only in the declarations; the runtime exports are the values listed above.

## 4. `tx` authoring namespace

### 4.1 Root members

<!-- tx-public-root:start -->
- `className`
- `compose`
- `condition`
- `create`
- `createTheme`
- `createThemeOverride`
- `css`
- `defineStyleContract`
- `defineTokens`
- `member`
- `packageTokens`
- `props`
- `recipe`
- `slotRecipe`
- `style`
- `token`
<!-- tx-public-root:end -->

| Member | Contract |
| --- | --- |
| `tx.create()` | Creates one or more named, module-scoped style handles from certified style objects. Named handles remain independently addressable and preserve entry identity. |
| `tx.style()` | Creates one standalone style handle. Its semantic validation is identical to a named style created through `tx.create()`. A style written as an object (`tx.style`, a `tx.create` member, `contract.style`) may be spread into another style at any path; its written fields land there ([Sharing styles](../guides/styling.md#sharing-styles)). |
| `tx.condition()` | Declares exactly one static condition segment without whitespace (TX1102 for empty/compound segments, TX1107 for whitespace; write `_` for spaces in arbitrary variants), used as a computed key `[c]: { … }` nested like a `$name` block; the installed Tailwind must accept the resulting classes. |
| `tx.member()` | Aims a token or variable at one directional property of the direction group of the key it is written under (`padding: tx.member("paddingInline", pad.ref)`); another property is TX1203. Compile-time only. |
| `tx.token()` | Creates a typed reference to a declared token path; it does not accept an arbitrary concrete CSS value. |
| `tx.defineTokens()` | Declares token metadata and nested token paths, including `DEFAULT`, under provider-certified theme namespaces. |
| `tx.createTheme()` | Defines a Theme Family from object or builder input and produces serializable theme attributes. |
| `tx.createThemeOverride()` | Defines a partial override for an existing Theme Family without changing family identity. Given `tx.packageTokens(...)`, it overrides that linked package contract's selected family, also under an application root. |
| `tx.packageTokens()` | Names a selected linked package's Token Contract by package name and export (`"<module>#<export>"` when the bare name is ambiguous), typed from the rebound contract, for `tx.createTheme` and `tx.createThemeOverride`. A compiler-owned static value with no runtime value; an unknown package or name is TX1602. |
| `tx.css` | Contains the bounded escape/resource helpers listed below. It is not a general CSS emitter. |
| `tx.compose()` | Composes direct handles in input order. Static composition folds completely; dynamic composition residualizes only the merge microkernel. Variable bindings are rejected. |
| `tx.props()` | Produces class/style props from handles and variable assignments, filters `false`/`null`/`undefined`, and preserves exact last-wins behavior. |
| `tx.className()` | Resolves supported direct, composed, recipe, and slot handles to a class string. Static calls fold; dynamic calls use only the bounded merge residual. |
| `tx.recipe()` | Declares a single-output variant recipe with optional base, variants, defaults, compounds, caller override, and empty (`{}`) choices. Each style is a declared handle or an inline `tx.style({...})`; a plain object is TX1006. |
| `tx.slotRecipe()` | Declares a multi-slot recipe with per-slot base, variants, compounds, caller overrides, and independently preserved slot provenance. |
| `tx.defineStyleContract()` | Declares a bounded cross-module style policy, `{ keys }`, and returns the `style()` certification operation. |

### 4.2 `tx.css` members

<!-- tx-public-css:start -->
- `animation`
- `cssValue`
- `cubicBezier`
- `raw`
- `shadow`
- `variable`
<!-- tx-public-css:end -->

| Member | Contract |
| --- | --- |
| `tx.css.raw()` | Writes one class as given while keeping the parse, availability, key (TX1203) and Style Contract checks; it takes one string literal without whitespace. |
| `tx.css.cssValue` | Interpolates a certified CSS value inside theme/resource authoring without widening arbitrary runtime CSS. |
| `tx.css.shadow()` | Creates a theme resource for shadow values under the certified resource namespace. |
| `tx.css.cubicBezier()` | Creates a certified cubic-bezier resource. |
| `tx.css.animation()` | Creates a certified animation resource and its required nested resources. |
| `tx.css.variable()` | Declares a statically named runtime CSS variable, `--tx-<namespace>-<name>`, for a key whose Tailwind utility takes a variable (TX1204 otherwise), with a collision-safe identity (TX1703). |

## 5. Protocol members

These members of returned values are public too, although they are not `tx` object keys.

| Protocol | Contract |
| --- | --- |
| `TxVariable.ref` | A typed style value reference to the variable’s stable CSS custom property, read only under the variable's key (TX1203). Cross-entry use is rejected. |
| `TxVariable.set(runtimeValue)` | Produces a bounded runtime assignment consumed by `tx.props()` (its `style`) and capable of causing an observable in-place DOM/computed-style update; `tx.className()` and `tx.compose()` reject it (TX1001). |
| `TxThemeFamily.attrs` | Serializable Theme Family attributes for light, dark, and system mode application, including SSR. |
| `TxThemeOverride.attrs` | Serializable attributes that select a partial override while preserving Theme Family identity. |
| `TxStyleContract.style()` | Creates a style certified against the declared keys and entry identity, only as the whole initializer of a top-level `const` (TX1003 otherwise). It styles the element itself under any condition. A property outside the keys (TX1301), a class or variant that targets another element (TX1302), a `utilities` class or marker (TX1304), a variable reference (TX1305) and a variant whose compiled selector has no `&` (TX1105) fail atomically. Every variant is checked with Tailwind's own compile of the class. |
| `TxRecipe()` | Applies defaults, explicit string/boolean selections, compounds, empty contributions, and caller override. Dynamic execution uses only the recipe residual. |
| `TxSlotRecipe()` | Applies the same selection contract per declared slot and supports icon/content-present and absent component shapes. |
| `tx.Infer` | Derives the public authoring type represented by a supported Tailwind-X declaration (a recipe's or slot recipe's selection, a contract's values); it has no runtime export. It is available on the root `tx` and on each `@tailwind-x/core/entries/<id>` facade. |

## 6. All callable members

The members of §4 and §5 in one list. A test exercises each one.

<!-- tx-public-semantic-rows:start -->
- `TxRecipe()`
- `TxSlotRecipe()`
- `TxStyleContract.style`
- `TxThemeFamily.attrs`
- `TxThemeOverride.attrs`
- `TxVariable.ref`
- `TxVariable.set`
- `tx.Infer`
- `tx.className`
- `tx.compose`
- `tx.condition`
- `tx.create`
- `tx.createTheme`
- `tx.createThemeOverride`
- `tx.css`
- `tx.css.animation`
- `tx.css.cssValue`
- `tx.css.cubicBezier`
- `tx.css.raw`
- `tx.css.shadow`
- `tx.css.variable`
- `tx.defineStyleContract`
- `tx.defineTokens`
- `tx.member`
- `tx.packageTokens`
- `tx.props`
- `tx.recipe`
- `tx.slotRecipe`
- `tx.style`
- `tx.token`
<!-- tx-public-semantic-rows:end -->

`TxRecipe()` and `TxSlotRecipe()` are the functions `tx.recipe` and `tx.slotRecipe` return.

## 7. Style and candidate semantics

A style key is the CSS property a class sets, named as in CSS-in-JS, with direction kept in the class; a class that sets several properties goes under its lead property ([keys and merging](keys-and-merging.md)). A class under another key is TX1203, a name that is not a key TX1209. Scalar and non-empty arrays preserve one atomic property assignment; an invalid member rejects the whole bundle. `utilities` holds only classes that set no CSS property (markers, unread custom properties, non-standard arbitrary properties, `verbatim-only` utilities) and never bypasses parsing or availability checks.

Nested variants, pseudo-elements, descendants, responsive behavior, custom variants, token references, runtime variables, and resources are checked against the Tailwind state of the entry. Handles, tokens, variables, themes and contracts of another entry are errors.

## 8. Static and residual production behavior

A module with only static styles compiles to JavaScript that imports no Tailwind-X runtime. Dynamic composition/props/class-name behavior may import only `@tailwind-x/runtime/merge`; dynamic recipe behavior may import only `@tailwind-x/runtime/recipe`. No `tx` call, manifest or build metadata remains in production JavaScript.

All utility CSS comes from the project's own Tailwind. The runtime and the hosts never generate CSS.

## 9. Themes, variables, SSR, and hydration

Theme values support scalar and `[light, dark]` forms, nested paths, `DEFAULT`, token and native references, and resource interpolation. Theme Family and Theme Override attributes serialize identically on the server and the client, and system mode follows the operating system's light or dark setting through CSS, so hydration needs no guess about the mode.

Assigning a variable (`TxVariable.set`) updates the element's computed style in place through its CSS custom property.

## 10. Style Contracts

A Style Contract is `{ keys }`: a positive allowlist of authoring keys, carried with both contract identity and policy identity. `contract.style()` admits a class only when every CSS property it sets is a longhand an allowed key allows, on every path and under any condition, and accepts only classes and variants that target the element itself. A contract's certification is a type: an empty style is certified only where its type says so, and it never becomes unrestricted implicitly.

A Style Contract keeps the entry it was declared in and certifies only there. A library's contract is the one exception: it carries its package (`Origin`), and a consumer reads a contract from another package as taking a style of any of its entries. In types the default entry is written `ProjectEntry` (`TxEntrySlot`), another entry by its name.

## 11. Package and host integration surfaces

The public facade subpaths route to separately built integration packages. Vite, webpack, PostCSS and Next.js all serve the same committed CSS of one build session. Every host ships the CSS of all the entry's classes; `reachableCss` is the session API for a tool that knows the complete module graph and wants less. The Next.js wrapper rejects Turbopack before it returns a configuration.

`@tailwind-x/core/vite` exports exactly these symbols: the live plugins (`default`, `plugins: [tx()]`) and `tailwindXFrame`, the preview host for one `proposed` result ([session reference](session.md#14-vite-live-and-frames) §14), with their option types. `default` and `tailwindXFrame` are its runtime values. `TxViteOptions.config` accepts a config-file path or `TxConfigInput` (optional; defaults to `tx.config.ts`); `cacheMode` selects the session store mode (see [Live](session.md#live)).

<!-- tailwind-x-vite-exports:start -->
- `default`
- `TailwindXFrameInput`
- `tailwindXFrame`
- `TxViteOptions`
<!-- tailwind-x-vite-exports:end -->

`@tailwind-x/core/webpack` exports the plugin class as `default` with its option type (`TxWebpackOptions.config: string | TxConfigInput`); the application imports each configured CSS entry itself. `@tailwind-x/core/next` exports the Next.js wrapper as `default` with its option type (`TxNextOptions.config: string | TxConfigInput`). `@tailwind-x/core/postcss` exports the PostCSS plugin creator as `default` with its option (`TxPostcssOptions.config: string | TxConfigInput`) and build types.

<!-- tailwind-x-webpack-exports:start -->
- `default`
- `TxWebpackOptions`
<!-- tailwind-x-webpack-exports:end -->

<!-- tailwind-x-next-exports:start -->
- `default`
- `TxNextOptions`
<!-- tailwind-x-next-exports:end -->

<!-- tailwind-x-postcss-exports:start -->
- `default`
- `TxPostcssBuild`
- `TxPostcssOptions`
<!-- tailwind-x-postcss-exports:end -->

`@tailwind-x/core/session` is the session API for tools (editors, visual editors, agents, custom hosts; [session reference](session.md)). It is **experimental** (§12). Its 5 runtime helpers are `createDevelopmentBuildSession`, `buildProjectOnce`, `cssRoutes`, `fileEvidence`, and `formatDiagnostics`; the rest are the session contract types. `TxDevelopmentBuildSession` exposes `start()`, `apply()`, `propose()`, `evidence()`, `candidates()` (taking `TxCandidateQuery`), `catalogue()`, `reachableCss()`, `rejectedFiles()`, `diagnose()`, `current()`, `css()`, `transform()`, and `dispose()`. `TxCandidateClassification.omitted` is a frozen `readonly TxOmittedDeclaration[]` when `css` is non-null; each entry's `reason` uses the closed `TxOmissionReason` union. `TxCandidateRules.css` is Tailwind's complete matching printed rule nodes and wrappers, sliced from the committed sheet for used candidates or, for the others, a query compiler of that call alone on the unchanged stylesheet, built with the current committed input and the call's candidates and then released; an answer depends on the call's other candidates only through that sheet, its shared nodes and the custom properties keyframes resolve through, never on earlier calls. Matching authored rules and shared selector nodes are included; unrelated shared root registrations and defaults are excluded ([session reference](session.md#f-candidate-and-catalogue-queries) F). The retained build compiler is unaffected.

<!-- tailwind-x-session-exports:start -->
- `buildProjectOnce`
- `createDevelopmentBuildSession`
- `cssRoutes`
- `fileEvidence`
- `formatDiagnostics`
- `TxArbitraryKind`
- `TxBuildSessionOptions`
- `TxCandidateAnswer`
- `TxCandidateClassification`
- `TxCandidateDelta`
- `TxCandidateFacts`
- `TxCandidateForm`
- `TxCandidateKind`
- `TxCandidateQuery`
- `TxCandidateResults`
- `TxCandidateRules`
- `TxCandidateSyntax`
- `TxCandidateValidation`
- `TxCatalogueAnswer`
- `TxChangeBatch`
- `TxCommittedEntryArtifacts`
- `TxConfigSource`
- `TxCssOverride`
- `TxCssRoute`
- `TxDevelopmentBuildSession`
- `TxDiagnosticData`
- `TxDigest`
- `TxEntryInputGraph`
- `TxEntryOutputDelta`
- `TxEntrySnapshot`
- `TxFileChange`
- `TxFileEvidence`
- `TxFileId`
- `TxFileRecord`
- `TxFileRole`
- `TxGeneratedArtifact`
- `TxGeneratedArtifactKind`
- `TxHostEffects`
- `TxOmissionReason`
- `TxOmittedDeclaration`
- `TxOneShotBuildOptions`
- `TxOutputDelta`
- `TxProjectSnapshot`
- `TxProposal`
- `TxProposalBatch`
- `TxRevision`
- `TxSourceRange`
- `TxSourceRef`
- `TxStyleEvidenceRow`
- `TxTransformRequest`
- `TxTransformResult`
- `TxTransition`
- `TxWatchContext`
- `TxWatchPlan`
<!-- tailwind-x-session-exports:end -->

### 11.1 `@tailwind-x/core/config`

Exports `defineConfig` (runtime identity helper) and the 16 configuration types: `TxBuildConfig`, `TxConfig`, `TxConfigInput`, `TxDynamicValuesConfig`, `TxEntryConfig`, `TxEntryInput`, `TxPackageConfig`, `TxPackageSigningKeyConfig`, `TxPackagesPolicyConfig`, `TxPackageTrustPolicy`, `TxPresetInput`, `TxProjectConfig`, `TxSharedConfig`, `TxStrictConfig`, `TxTrustConfig`, and `TxTypegenConfig`.

### 11.2 The `tx` command

The `tx` executable (`bin.tx`) dispatches the following commands: `version`, `init`, `prepare`, `build`, `check` (with `--watch`), `doctor`, `inspect` (`inspect token`, `inspect theme`), `explain`, and `package` (with `--watch`). A tool that runs it as a process reads its [JSON reports](../guides/integrations.md#output-formats), whose schema is `@tailwind-x/core/diagnostics.schema.json`; the package exports no function that runs it in process.

### 11.3 `@tailwind-x/core/eslint`

Exports `default` (the ESLint plugin object), `configs` (`recommended`, ESLint flat config), and `rules` (`no-method-extraction`, `no-dynamic-access`, `module-scope-markers`). Types reference the peer `eslint` package directly.

### 11.4 `@tailwind-x/core/entries/*`

Per-entry authoring facades (`@tailwind-x/core/entries/<id>`). The runtime export is a `tx` placeholder that throws `TX1804` if loaded without the TX build integration; entry-scoped types come from `.tx/types/entries.d.ts` generated by `tx prepare`.

### 11.5 `@tailwind-x/core/internal`

The types behind the public ones; it has no runtime export. The files `tx prepare` writes under `.tx/` import them, and TypeScript names them in the declarations of a library that exports TX styles. Do not import them in your own sources.

<!-- tailwind-x-internal-exports:start -->
- `DefaultTxSchema`
- `NormalizeStyleContractPolicy`
- `Project`
- `ProjectEntries`
- `ProjectEntry`
- `ProjectSchema`
- `ProjectStyleNode`
- `StaticNonEmptyLiteral`
- `TxEntrySlot`
- `TxPackageTokenShapes`
- `TxSchema`
- `TxTokenSlot`
- `TxTokenTree`
- `__tx_types_missing__run_tx_prepare__`
<!-- tailwind-x-internal-exports:end -->

### 11.6 `@tailwind-x/runtime`

`@tailwind-x/runtime` publishes three public subpath entry points plus `./internal`:

| Entry point | Runtime exports | Type exports |
| --- | --- | --- |
| `./merge` | `className`, `compose`, `mergeAssignments`, `props`, `residualVariable` | `MergeAssignment`, `MergeClass`, `ResidualResolvedProps`, `ResidualStyleBundle`, `ResidualStyleHandle`, `ResidualStyleInput`, `ResidualVariableBinding` |
| `./recipe` | `createRecipe`, `createSlotRecipe` | `ResidualEmptyChoice`, `ResidualRecipeConfig`, `ResidualSlotRecipeConfig` |
| `./theme` | `themeFamily`, `themeOverride` | `ResidualThemeFamily`, `ResidualThemeMode`, `ResidualThemeOverride` |

`@tailwind-x/runtime/internal`: compiler-internal; used by `@tailwind-x/core`; not a user API; may change in any release. Exports the 7 cell helpers: `CLASS_IMPORTANT`, `CLASS_NARROWABLE`, `CLASS_NARROWER`, `CLASS_UNCERTIFIED`, `cellModeMask`, `decodeCell`, `overlapModes`.

Every other `@tailwind-x/*` workspace is private and is never a dependency of an application or a library.

## 12. Compatibility

Both packages follow semantic versioning for what this page lists, with these exceptions:

- **`@tailwind-x/core/session` is experimental**, and so is `tailwindXFrame` of `@tailwind-x/core/vite`, which serves its proposals: a minor release may change them, and the changelog names each change. A tool built on them pins the exact version.
- **`@tailwind-x/core/internal`**: its names resolve for a whole major version, so a published library's declarations keep working; what they contain may change in any release.
- **`@tailwind-x/runtime/internal`** may change in any release.

Artifact layouts, manifests, generated hashes and other internal identities are not part of it. An unsupported call fails with a TX diagnostic: the error carries `code` (equal to `diagnostic.code`), `diagnostics` and a message that starts with `TX####:`.
