/**
 * `ModuleAnalysis` (architecture §10.3): what the frontend proves about one source file, and the compiler's only view of it.
 * It is a function of the file's bytes alone, memoized per (file, content digest), so it never depends on another
 * file, on Tailwind or on knowledge: a value imported from another module stays a symbolic `import` node, and the
 * compiler links it. No AST crosses this boundary; every node carries its source range.
 *
 * Ranges are UTF-16 offsets `[start, end)` into the file's text (`SourceText` converts them). The IR is closed: each
 * form the static language allows has one node kind, and anything else is a diagnostic at analysis time.
 */
import type { TxDiagnostic, TxErrorCode } from '@tailwind-x/model'

/** `[start, end)` in UTF-16 code units of the file's text. */
export type Range = readonly [start: number, end: number]

/** One class string as written, with its range (the quotes excluded). */
export interface ClassLiteral {
    readonly value: string
    readonly range: Range
}

/**
 * One item of a key's value (keys-and-merging §5): a class string; `tx.css.raw("…")`, a class written with explicit
 * intent; a reference the compiler materializes into a class from the key it stands under (`progress.ref`); or
 * `tx.member("paddingInline", ref)`, a reference aimed at one direction of the key. The compiler resolves references.
 */
export type ValueItem =
    | {
          readonly kind: 'class'
          readonly value: string
          /** The content range, for class diagnostics. */
          readonly range: Range
          /** The whole literal node when written in place, otherwise null (session reference B3). */
          readonly literal: Range | null
      }
    | {
          readonly kind: 'raw'
          /** The candidate and its range (the quotes excluded). */
          readonly value: string
          readonly range: Range
          /** The whole `tx.css.raw(...)` call. */
          readonly call: Range
      }
    | { readonly kind: 'ref'; readonly ref: ValueNode; readonly range: Range }
    | {
          readonly kind: 'member'
          /** The directional property (`paddingInline`) and its range. */
          readonly property: ClassLiteral
          readonly ref: ValueNode
          readonly range: Range
      }

/** A key's value: one item or a non-empty array of them, in order. */
export interface ClassesNode {
    readonly kind: 'classes'
    readonly values: readonly ValueItem[]
    readonly range: Range
}

/** `key: value` in a style object: a key (`padding`) or `utilities`. Validated by the compiler against knowledge. */
export interface WriteEntry {
    readonly kind: 'write'
    readonly key: string
    readonly keyRange: Range
    readonly value: ClassesNode
    readonly range: Range
}

/** `$name: { … }`: the nested style applies under the project variant `name` (`$hover` → `hover`). */
export interface VariantEntry {
    readonly kind: 'variant'
    readonly name: string
    readonly nameRange: Range
    readonly style: StyleNode
    readonly range: Range
}

/**
 * `...value` in a style object: the entries of a style written as an object (`tx.style`, a `tx.create` member,
 * `contract.style`) at this place, so a later key replaces theirs. The compiler resolves the value; any other value
 * there is TX1002.
 */
export interface SpreadEntry {
    readonly kind: 'spread'
    readonly value: ValueNode
    readonly range: Range
}

/**
 * `[cond]: { … }`: the nested style applies under the condition segment that `cond` names (`const cond =
 * tx.condition("[&>svg]")`), in source nesting order. The compiler resolves the reference.
 */
export interface ConditionEntry {
    readonly kind: 'condition'
    readonly condition: ValueNode
    readonly style: StyleNode
    readonly range: Range
}

export type StyleEntry =
    | WriteEntry
    | VariantEntry
    | SpreadEntry
    | ConditionEntry

/** A style object literal: its entries in source order. */
export interface StyleNode {
    readonly kind: 'style'
    readonly entries: readonly StyleEntry[]
    readonly range: Range
}

/**
 * A value at a use site or in a declaration. Static references (`call`, `local`, `import`, `member`) name what the
 * compiler resolves; `when`, `either`, `fallback` and `empty` are the runtime choices a call site may make between them; `list` is
 * an array of values; `dynamic` is any other runtime expression, kept as source text.
 */
export type ValueNode =
    | { readonly kind: 'call'; readonly call: number; readonly range: Range }
    | { readonly kind: 'local'; readonly name: string; readonly range: Range }
    | {
          readonly kind: 'import'
          /** Index into `imports`. */
          readonly import: number
          /** The imported name; `default` for a default import, `*` for the namespace itself. */
          readonly name: string
          readonly range: Range
      }
    | {
          readonly kind: 'member'
          readonly object: ValueNode
          readonly name: string
          /** The member's name as written (`title` in `styles.title`, the literal in `styles["title"]`). */
          readonly nameRange: Range
          readonly range: Range
      }
    /** `test && value`, and `test ? value : empty`. */
    | {
          readonly kind: 'when'
          readonly test: Range
          readonly value: ValueNode
          readonly range: Range
      }
    /** `test ? whenTrue : whenFalse`. */
    | {
          readonly kind: 'either'
          readonly test: Range
          readonly whenTrue: ValueNode
          readonly whenFalse: ValueNode
          readonly range: Range
      }
    /** `(test && value) || otherwise`: the fallback runs if either left operand is falsy. */
    | {
          readonly kind: 'fallback'
          readonly test: Range
          readonly value: ValueNode
          readonly otherwise: ValueNode
          readonly range: Range
      }
    /** `false`, `null`, `undefined` written at a use site: contributes nothing. */
    | { readonly kind: 'empty'; readonly range: Range }
    /**
     * `variable.set(expression)`: a run-time value bound to a `tx.css.variable()` (for `tx.props` only). `variable` is
     * the static reference the method is read from; `value` is the argument, kept as source text.
     */
    | {
          readonly kind: 'set'
          readonly variable: ValueNode
          readonly value: Range
          readonly range: Range
      }
    /**
     * `[a, b]`: its elements in order; nested arrays are nested lists. An element that is not statically readable (a
     * spread, a hole, any other expression) is `dynamic`; the list itself stays a list.
     */
    | {
          readonly kind: 'list'
          readonly elements: readonly ValueNode[]
          readonly range: Range
      }
    /**
     * `recipe(selection, ...styles)`: a call of a static reference with a literal selection (`button({ size: "lg" })`,
     * `button()`) and static styles. The compiler folds it when the callee is a recipe; otherwise it is a runtime value.
     */
    | {
          readonly kind: 'invoke'
          readonly callee: ValueNode
          readonly selection: readonly RecipeSelection[] | null
          readonly args: readonly ValueNode[]
          readonly range: Range
      }
    /** A local const invocation: retain its shape, but never substitute its initializer at the use site. */
    | {
          readonly kind: 'localShape'
          readonly value: ValueNode
          readonly range: Range
      }
    | { readonly kind: 'dynamic'; readonly range: Range }

/** A diagnostic held back until a use makes it one. */
export interface AnalysisProblem {
    readonly code: TxErrorCode
    readonly message: string
    readonly range: Range
}

/**
 * One style of a recipe part: the style value as written (a declared handle, an inline `tx.style({...})`), and for a
 * slot recipe the slot it styles. A part written `{}` has no styles.
 */
export interface RecipeStyle {
    readonly slot: ClassLiteral | null
    readonly value: ValueNode
}

/** A choice of an axis: its name as written (`sm`, `true`) and its styles. */
export interface RecipeChoice {
    readonly name: ClassLiteral
    readonly styles: readonly RecipeStyle[]
}

/** A variant axis and its choices, in source order. */
export interface RecipeAxis {
    readonly name: ClassLiteral
    readonly choices: readonly RecipeChoice[]
}

/** `axis: value` in `defaultVariants` or a compound's `when`: the literal as written (a boolean selects `'true'`). */
export interface RecipeSelection {
    readonly axis: ClassLiteral
    readonly value: string | number | boolean
    readonly range: Range
}

export interface RecipeCompound {
    readonly when: readonly RecipeSelection[]
    readonly styles: readonly RecipeStyle[]
    readonly range: Range
}

/**
 * A `tx.recipe` / `tx.slotRecipe` configuration (styling guide "Recipes and slots"): resolved in order base → axes in
 * declaration order → compounds in declaration order → the caller's styles. `slots` is `null` for a plain recipe.
 */
export interface RecipeConfig {
    readonly slots: readonly ClassLiteral[] | null
    readonly base: readonly RecipeStyle[]
    readonly axes: readonly RecipeAxis[]
    readonly defaults: readonly RecipeSelection[]
    readonly compounds: readonly RecipeCompound[]
}

/** `name: value` in a token tree or a theme values object: the key as written (a number key as its decimal text). */
export interface TreeEntry<Value> {
    readonly name: ClassLiteral
    readonly value: Value
    readonly range: Range
}

/** `tx.token()` in a token tree; `override` is `true` for `tx.token({ override: "tailwind-default" })`. */
export interface TokenLeaf {
    readonly kind: 'token'
    readonly override: boolean
    readonly range: Range
}

/** A group of a token tree: nested groups ending in leaves, in source order. */
export interface TokenGroup {
    readonly kind: 'group'
    readonly entries: readonly TreeEntry<TokenGroup | TokenLeaf>[]
    readonly range: Range
}

/** One `@keyframes` step of `tx.css.animation()`: its selector (`from`, `50%`) and declarations (numbers as text). */
export interface KeyframeStep {
    readonly selector: ClassLiteral
    readonly declarations: readonly {
        readonly property: ClassLiteral
        readonly value: ClassLiteral
    }[]
}

/**
 * The value of one theme leaf (tokens-and-themes guide "Complete Theme Families", "Derived tokens", "Native Tailwind
 * theme primitives", "Structured values"). The compiler checks each against its namespace.
 */
export type ThemeScalar =
    | {
          readonly kind: 'literal'
          readonly value: string | number
          readonly range: Range
      }
    /** `t.color.palette.brand[500]` in the builder form: the path from the builder's parameter, namespace group first. */
    | {
          readonly kind: 'token'
          readonly path: readonly string[]
          readonly range: Range
      }
    /** A static reference written in place of a value (`tokens.color.accent`); the compiler resolves it. */
    | { readonly kind: 'ref'; readonly ref: ValueNode; readonly range: Range }
    /** `t.native.color("zinc-200")`: a Tailwind default by name. */
    | {
          readonly kind: 'native'
          readonly namespace: ClassLiteral
          readonly name: ClassLiteral
          readonly range: Range
      }
    /** `tx.css.cssValue\`calc(${a} * 2)\``: the template's text parts and the token references between them. */
    | {
          readonly kind: 'cssValue'
          readonly quasis: readonly string[]
          readonly refs: readonly ThemeScalar[]
          readonly range: Range
      }
    | {
          readonly kind: 'shadow'
          readonly layers: readonly ClassLiteral[]
          readonly range: Range
      }
    | {
          readonly kind: 'cubicBezier'
          readonly args: readonly number[]
          readonly range: Range
      }
    /** `{ family: ["Inter", "ui-sans-serif"] }`. */
    | {
          readonly kind: 'family'
          readonly fonts: readonly ClassLiteral[]
          readonly range: Range
      }
    /** `tx.css.animation({ value, keyframes })`. */
    | {
          readonly kind: 'animation'
          readonly value: ClassLiteral
          readonly keyframes: readonly KeyframeStep[]
          readonly range: Range
      }

/**
 * A value in a theme values object: a leaf's scalar, a `[light, dark]` pair, a nested group, or `invalid` for a leaf
 * the frontend already reported (so the compiler neither reports it missing nor checks it).
 */
export type ThemeValue =
    | ThemeScalar
    | {
          readonly kind: 'pair'
          readonly light: ThemeScalar
          readonly dark: ThemeScalar
          readonly range: Range
      }
    | ThemeValues
    | { readonly kind: 'invalid'; readonly range: Range }

/** A theme values object (or one of its groups): its entries in source order. */
export interface ThemeValues {
    readonly kind: 'values'
    readonly entries: readonly TreeEntry<ThemeValue>[]
    readonly range: Range
}

export type TxMethod =
    | 'create'
    | 'style'
    | 'condition'
    | 'variable'
    | 'props'
    | 'className'
    | 'compose'
    | 'recipe'
    | 'slotRecipe'
    | 'defineStyleContract'
    /** `contract.style({...})`: not a facade method; a call of a static reference's `style` the compiler links. */
    | 'contractStyle'
    | 'defineTokens'
    | 'createTheme'
    | 'createThemeOverride'
    /** `tx.packageTokens(pkg, name)`: a linked package's Token Contract, rebound into the entry. */
    | 'packageTokens'
    /** `tx.css.raw(...)` and `tx.member(...)` are items of a key's value, read with the style: never a `TxCall`. */
    | 'raw'
    | 'member'
    /**
     * `tx.token()` is read with its tree, and `tx.css.cssValue` / `shadow` / `cubicBezier` / `animation` with the theme
     * values that hold them: never a `TxCall`.
     */
    | 'token'
    | 'cssValue'
    | 'shadow'
    | 'cubicBezier'
    | 'animation'

/** One named style of `tx.create({ name: { … } })`. */
export interface CreateMember {
    readonly name: string
    readonly nameRange: Range
    readonly style: StyleNode
}

/** One `tx.*` call. Its whole range is owned by TX: the compiler replaces it in the residual. */
export type TxCall =
    | (CallBase & {
          readonly method: 'create'
          readonly members: readonly CreateMember[]
      })
    | (CallBase & { readonly method: 'style'; readonly style: StyleNode })
    /** `tx.condition("[&>svg]")`: one variant segment; `null` when the argument is not one (reported). */
    | (CallBase & {
          readonly method: 'condition'
          readonly segment: ClassLiteral | null
      })
    /**
     * `tx.css.variable("width", { name: "progress" })`: a CSS variable a style reads (`.ref`) and `tx.props` binds
     * (`.set(value)`). `key` and `name` are `null` when not static (reported).
     */
    | (CallBase & {
          readonly method: 'variable'
          readonly key: ClassLiteral | null
          readonly name: ClassLiteral | null
      })
    | (CallBase & {
          readonly method: 'props' | 'className' | 'compose'
          readonly args: readonly ValueNode[]
      })
    /** `tx.defineStyleContract(name, { keys })`: `null` parts are not readable (reported). */
    | (CallBase & {
          readonly method: 'defineStyleContract'
          readonly name: ClassLiteral | null
          readonly keys: readonly ClassLiteral[] | null
      })
    /**
     * `const value = contract.style({...})` at the top level: a call of a static reference's `style` with one style
     * object. The compiler links `contract`; when it is no Style Contract the call is not TX's and its `problems` (the
     * style object's diagnostics, held back) are dropped.
     */
    | (CallBase & {
          readonly method: 'contractStyle'
          readonly contract: ValueNode
          readonly style: StyleNode
          readonly problems: readonly AnalysisProblem[]
      })
    /** `tx.recipe({...})` / `tx.slotRecipe({...})`: `null` when the configuration is not readable (reported). */
    | (CallBase & {
          readonly method: 'recipe' | 'slotRecipe'
          readonly recipe: RecipeConfig | null
      })
    /** `tx.defineTokens({ color: {...}, ... })`: its namespace groups; `null` when the tree is not readable (reported). */
    | (CallBase & {
          readonly method: 'defineTokens'
          readonly groups: TokenGroup | null
      })
    /**
     * `tx.createTheme(contract, values, { defaultMode, root })`. `values` is an object literal, the builder's returned
     * object (`builder` names its parameter), or a module-scope `const` object literal of this file; `null` when not
     * readable (reported). Options not written are `null`.
     */
    | (CallBase & {
          readonly method: 'createTheme'
          readonly contract: ValueNode
          readonly values: ThemeValues | null
          readonly builder: string | null
          readonly defaultMode: ClassLiteral | null
          readonly root: boolean | null
      })
    /**
     * `tx.packageTokens(pkg, name)`: a linked package's Token Contract by its package name and contract name (`uiTokens`
     * or `src/design.ts#uiTokens`). A compile-only value; `null` parts are not readable (reported).
     */
    | (CallBase & {
          readonly method: 'packageTokens'
          readonly package: ClassLiteral | null
          readonly name: ClassLiteral | null
      })
    /** `tx.createThemeOverride(family, values)`: a Theme Family (or a package contract) and a partial of its values. */
    | (CallBase & {
          readonly method: 'createThemeOverride'
          readonly family: ValueNode
          readonly values: ThemeValues | null
      })

interface CallBase {
    /** Its index in `calls`, in source order. */
    readonly id: number
    readonly range: Range
    /** The module-scope `const` it initializes, or `null` (a call inside a function or an expression). */
    readonly declaration: string | null
}

/**
 * How a module reaches another: a static `import` or a re-export source (`static`), `import './m'`
 * with no value binding (`side-effect`), a literal `import('./m')` (`dynamic`), or a literal `require('./m')` or
 * `import x = require('./m')` (`require`). Type-only imports carry no value and are not recorded.
 */
export type ImportForm = 'static' | 'side-effect' | 'dynamic' | 'require'

/**
 * A module another module reaches: an `import` declaration with a value binding, the source of a re-export
 * (`export { a } from './m'`, `export * from './m'`: `names: []`, `namespace: null`), a side-effect import, or a literal
 * `import()` / `require()` (`names: []`; `namespace` is the local of `import x = require()`).
 */
export interface ImportRecord {
    readonly form: ImportForm
    readonly specifier: string
    readonly names: readonly {
        readonly imported: string
        readonly local: string
    }[]
    /** `import * as local`. */
    readonly namespace: string | null
    readonly range: Range
}

/** A module-scope `const` whose initializer the frontend evaluated. */
export interface BindingRecord {
    readonly name: string
    readonly value: ValueNode
    readonly range: Range
}

/**
 * An export: of a local binding (`export const`, `export { a as b }`), or re-exported from another module through an
 * `ImportRecord` (an imported local exported again is a re-export too). `export * from './m'` is
 * `{ name: '*', imported: '*' }`; `export * as ns from './m'` is `{ name: 'ns', imported: '*' }`.
 */
export type ExportRecord =
    | { readonly kind: 'local'; readonly name: string; readonly local: string }
    | {
          readonly kind: 'reexport'
          readonly name: string
          readonly import: number
          readonly imported: string
      }

/** A lexical runtime facade reference and whether analysis has already rejected the use. */
export interface FacadeReference {
    readonly range: Range
    readonly kind: 'owned' | 'rejected'
}

export interface ModuleAnalysis {
    readonly format: 1
    /** The digest of the analyzed bytes. */
    readonly source: string
    /** The local names bound to the `tx` facade, and the facade specifier they came from (`null`: no facade import). */
    readonly facade: {
        readonly specifier: string
        readonly locals: readonly string[]
        /**
         * What the residual deletes, sorted and disjoint: each facade `import` declaration whole, or, when it also
         * imports another value, only its `tx` specifiers with their separating commas.
         */
        readonly ranges: readonly Range[]
        /** Runtime identifier references resolved to the facade binding, classified by analysis. */
        readonly references: readonly FacadeReference[]
    } | null
    readonly imports: readonly ImportRecord[]
    /** The module calls `import()` or `require()` with a specifier that is not a literal: it may reach any module. */
    readonly opaqueImports: boolean
    readonly bindings: readonly BindingRecord[]
    readonly exports: readonly ExportRecord[]
    readonly calls: readonly TxCall[]
    /** The ranges TX owns, sorted and disjoint: every `tx.*` call. */
    readonly owned: readonly Range[]
    /** The file's text with every owned range blanked byte for byte (UTF-8 spaces, line terminators kept), for Oxide. */
    readonly projection: string
    readonly diagnostics: readonly TxDiagnostic[]
    /**
     * Raw class consumers a static reference reaches (TX1502, TX1504; frontend/src/analysis/raw_flow.ts): `value` is the
     * reference, or a `list` of them; `consumer` names the consumer and the helpers on the way (`pick() → clsx()`);
     * `range` is where it is reported. The compiler designates the value and decides.
     */
    readonly rawUses: readonly RawUse[]
    /**
     * Uses of a static reference's `style` that certify nothing (TX1003 when the reference is a Style Contract): the
     * call inside a function, JSX or another call, a read without a call, element access, destructuring.
     */
    readonly contractUses: readonly ContractUse[]
}

/** A static reference's invalid contract use: a misplaced style use or another member. */
export interface ContractUse {
    readonly contract: ValueNode
    readonly code: 'TX1003' | 'TX1006'
    readonly message: string
    readonly range: Range
}

/** One raw class consumer and the static references that reach it. */
export interface RawUse {
    readonly value: ValueNode
    readonly consumer: string
    readonly range: Range
}
