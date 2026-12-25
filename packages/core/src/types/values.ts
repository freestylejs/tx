/** Handles, raw candidates, variables, members, tokens and themes: the values a style or theme holds. */
import type {
    txCssExpressionBrand,
    txEntryBrand,
    txMemberBrand,
    txNativeRefBrand,
    txPackageTokensBrand,
    txRawCandidateBrand,
    txStructuredValueBrand,
    txThemeFamilyBrand,
    txThemeOverrideBrand,
    txTokenContractBrand,
    txTokenRefBrand,
    txTokenSlotBrand,
    txVariableBindingBrand,
    txVariableBrand,
    txVariantEntryBrand,
    txVariantKeyBrand,
} from './brands.ts'
import type {
    DefaultTxSchema,
    ProjectEntry,
    TxThemeMode,
    TxEntry,
    TxEntryName,
    TxSchema,
} from './project.ts'

/**
 * Public opaque handle. The linked runtime shape is never exposed. Without an
 * argument it is a handle of the active entry, so `xstyle?: TxStyleHandle`
 * flows into `tx.props`.
 */
export type TxStyleHandle<EntryId extends TxEntry = ProjectEntry> = {
    readonly [txEntryBrand]: TxEntryName<EntryId>
}

/**
 * Public opaque variable binding. The runtime binding shape is never exposed.
 * Without an argument it is a binding of the active entry.
 */
export type TxVariableBinding<EntryId extends TxEntry = ProjectEntry> = {
    readonly [txVariableBindingBrand]: TxEntryName<EntryId>
}

export type TxRawCandidate<
    Candidate extends string = string,
    EntryId extends TxEntry = TxEntry,
> = {
    readonly [txRawCandidateBrand]: Candidate
    readonly [txEntryBrand]: TxEntryName<EntryId>
}

/**
 * `Candidate` when it is one class written as a string literal: `tx.css.raw()` takes a literal (TX1001), non-empty and
 * without whitespace (TX1201). Whether Tailwind takes it, and under which key, is checked at build.
 */
export type TxRawClass<Candidate extends string> = string extends Candidate
    ? never
    : Candidate extends '' | `${string}${' ' | '\t' | '\n' | '\r'}${string}`
      ? never
      : Candidate

export type TxOneOrMany<T> = T | readonly [T, ...T[]]

export type TxVariantKey<
    Segment extends string = string,
    EntryId extends TxEntry = TxEntry,
> = symbol & {
    readonly [txVariantKeyBrand]: Segment
    readonly [txVariantEntryBrand]: TxEntryName<EntryId>
}

/**
 * `Segment` when it is one variant segment: a non-empty string literal with no
 * whitespace and no colon outside brackets or parentheses (`[&:hover>svg]` and
 * `[&_.child]` are valid). A non-literal string is TX1001, several segments
 * (`md:hover`) TX1102, and whitespace (`[& .child]`) TX1107 at build; each is
 * `never` here.
 */
export type TxConditionSegment<Segment extends string> = string extends Segment
    ? never
    : Segment extends
            | ''
            | `${string}${' ' | '\t' | '\n' | '\r' | '\f' | '\v'}${string}`
      ? never
      : TxTopLevelColon<Segment> extends true
        ? never
        : Segment

/** Whether a colon appears at bracket depth 0, counted as the frontend counts it (`[`/`(` open, `]`/`)` close). */
type TxTopLevelColon<
    Text extends string,
    Open extends unknown[] = [],
> = Text extends `${infer Head}${infer Rest}`
    ? Head extends '[' | '('
        ? TxTopLevelColon<Rest, [...Open, Head]>
        : Head extends ']' | ')'
          ? TxTopLevelColon<
                Rest,
                Open extends [unknown, ...infer Outer] ? Outer : []
            >
          : Head extends ':'
            ? Open extends []
                ? true
                : TxTopLevelColon<Rest, Open>
            : TxTopLevelColon<Rest, Open>
    : false

type TxLetter =
    | 'a'
    | 'b'
    | 'c'
    | 'd'
    | 'e'
    | 'f'
    | 'g'
    | 'h'
    | 'i'
    | 'j'
    | 'k'
    | 'l'
    | 'm'
    | 'n'
    | 'o'
    | 'p'
    | 'q'
    | 'r'
    | 's'
    | 't'
    | 'u'
    | 'v'
    | 'w'
    | 'x'
    | 'y'
    | 'z'
type TxNameStart = TxLetter | Uppercase<TxLetter> | '_'
type TxNameCharacter =
    | TxNameStart
    | '-'
    | '0'
    | '1'
    | '2'
    | '3'
    | '4'
    | '5'
    | '6'
    | '7'
    | '8'
    | '9'

/** Whether every character of `Text` is a letter, a digit, `_` or `-`. */
type TxNameRest<Text extends string> = Text extends `${infer Head}${infer Rest}`
    ? Head extends TxNameCharacter
        ? TxNameRest<Rest>
        : false
    : true

/**
 * `Name` when it names a CSS variable, as the frontend reads it: a string literal of letters, digits, `_` and `-`,
 * starting with a letter or `_` (`--tx-<namespace>-<name>`). A non-literal or another name is TX1001 at build, an
 * empty one TX1202; each is `never` here.
 */
export type TxVariableName<Name extends string> = string extends Name
    ? never
    : Name extends `${infer Head}${infer Rest}`
      ? Head extends TxNameStart
          ? TxNameRest<Rest> extends true
              ? Name
              : never
          : never
      : never

/**
 * A variable's `.ref` (keys-and-merging §5): a style reads it under the variable's key, alone, in an array or through
 * `tx.member()`; under another key it is TX1203, and each generated key lists the references it takes.
 */
export type TxVariableRef<Key extends string, EntryId extends TxEntry> = {
    readonly [txVariableBrand]: Key
    readonly [txEntryBrand]: TxEntryName<EntryId>
}

/**
 * `tx.member(property, value)`: a token or variable aimed at one direction of
 * the direction group it is written under (`paddingInline` under `padding`).
 * Each generated key lists the directions and values it accepts.
 */
export type TxMemberRef<Member extends string, Value> = {
    readonly [txMemberBrand]: {
        readonly member: Member
        readonly value: Value
    }
}

/**
 * `tx.css.variable(key, { name })`: `ref` reads the variable in a style; `set(value)` binds a value, which only
 * `tx.props()` takes (in `tx.className()` and `tx.compose()` it is TX1001).
 */
export interface TxVariable<Key extends string, EntryId extends TxEntry> {
    readonly ref: TxVariableRef<Key, EntryId>
    set(value: string | number): TxVariableBinding<EntryId>
}

export interface TxTokenMetadata {
    readonly description?: string
    readonly deprecated?: boolean | string
    readonly override?: 'tailwind-default'
}

export type TxTokenSlot = {
    readonly [txTokenSlotBrand]: true
}

export type TxTokenRef<
    Namespace extends string = string,
    Path extends string = string,
    EntryId extends TxEntry = TxEntry,
> = symbol & {
    readonly [txTokenRefBrand]: {
        readonly namespace: Namespace
        readonly path: Path
    }
    readonly [txEntryBrand]: TxEntryName<EntryId>
}

export type TxNativeRef<
    Namespace extends string = string,
    Name extends string = string,
    EntryId extends TxEntry = TxEntry,
> = {
    readonly [txNativeRefBrand]: {
        readonly namespace: Namespace
        readonly name: Name
    }
    readonly [txEntryBrand]: TxEntryName<EntryId>
}

export interface TxTokenTree {
    readonly [key: string]: TxTokenSlot | TxTokenTree
}

export type JoinTokenPath<
    Prefix extends string,
    Key extends PropertyKey,
> = Key extends string | number
    ? Prefix extends ''
        ? `${Key}`
        : `${Prefix}.${Key}`
    : never

export type TxTokenTreeReferences<
    Tree,
    Namespace extends string,
    EntryId extends TxEntry,
    Prefix extends string = '',
> = {
    readonly [Key in keyof Tree]: Tree[Key] extends TxTokenSlot
        ? TxTokenRef<Namespace, JoinTokenPath<Prefix, Key>, EntryId>
        : Tree[Key] extends Readonly<Record<string, unknown>>
          ? TxTokenTreeReferences<
                Tree[Key],
                Namespace,
                EntryId,
                JoinTokenPath<Prefix, Key>
            >
          : never
}

export type TxTokenReferences<Shape, EntryId extends TxEntry = TxEntry> = {
    readonly [Namespace in keyof Shape]: Namespace extends string
        ? TxTokenTreeReferences<Shape[Namespace], Namespace, EntryId>
        : never
}

export type TxTokenContract<
    Shape extends Readonly<Record<string, TxTokenTree>> = Readonly<
        Record<string, TxTokenTree>
    >,
    EntryId extends TxEntry = TxEntry,
> = TxTokenReferences<Shape, EntryId> & {
    readonly [txTokenContractBrand]: {
        readonly shape: Shape
        readonly entryId: TxEntryName<EntryId>
    }
}

/** The selected linked packages' Token Contract shapes typegen records. */
export type TxPackageTokenShapes<Schema extends TxSchema> = Schema extends {
    readonly PackageTokens: infer Shapes extends object
}
    ? Shapes
    : {}

/**
 * A selected linked package's Token Contract, rebound into the entry
 * (`tx.packageTokens`); a compiler-owned static value.
 */
export type TxPackageTokenContract<
    Shape extends Readonly<Record<string, TxTokenTree>> = Readonly<
        Record<string, TxTokenTree>
    >,
    EntryId extends TxEntry = TxEntry,
> = TxTokenContract<Shape, EntryId> & {
    readonly [txPackageTokensBrand]: true
}

export type TxContractShape<Contract> = Contract extends {
    readonly [txTokenContractBrand]: { readonly shape: infer Shape }
}
    ? Shape
    : never

export type TxCssExpression<EntryId extends TxEntry = TxEntry> = {
    readonly [txCssExpressionBrand]: TxEntryName<EntryId>
}

export type TxShadowValue = { readonly [txStructuredValueBrand]: 'shadow' }
export type TxCubicBezierValue = {
    readonly [txStructuredValueBrand]: 'cubic-bezier'
}
export interface TxAnimationResource {
    readonly [txStructuredValueBrand]: 'animation'
}

/** A text size with its companions: shared by both modes, never one side of a `[light, dark]` pair. */
export type TxStructuredTextValue = {
    readonly size: string
    readonly lineHeight?: string
    readonly letterSpacing?: string
    readonly fontWeight?: string | number
}

export type TxTextValue = string | TxStructuredTextValue

export type TxFontFamilyValue = string | { readonly family: readonly string[] }

/** The references every value kind but an animation takes: a token, a native default, or a `tx.css.cssValue` expression. */
export type TxThemeReference<
    Namespace extends PropertyKey,
    EntryId extends TxEntry,
> =
    | TxTokenRef<Namespace & string, string, EntryId>
    | TxNativeRef<Namespace & string, string, EntryId>
    | TxCssExpression<EntryId>

/**
 * What one value of a namespace may be, by the namespace's value kind (`ThemeNamespaceCapabilities`, the compiler's
 * `valueKindOf`): an animation takes `tx.css.animation()` alone; a text size a size or `{ size, lineHeight, … }`; a font
 * family a stack or `{ family }`; a shadow or filter `tx.css.shadow()`; an easing `tx.css.cubicBezier()`; a weight,
 * line height or other number-valued kind a number; any other value a string. The compiler checks the text (TX1261).
 */
export type TxNamespaceScalar<
    Schema extends TxSchema,
    Namespace extends PropertyKey,
    EntryId extends TxEntry,
> =
    TxNamespaceValueKind<Schema, Namespace> extends 'animation'
        ? TxAnimationResource
        :
              | TxThemeReference<Namespace, EntryId>
              | (TxNamespaceValueKind<Schema, Namespace> extends 'text'
                    ? TxTextValue
                    : TxNamespaceValueKind<
                            Schema,
                            Namespace
                        > extends 'font-family'
                      ? TxFontFamilyValue
                      : TxNamespaceValueKind<Schema, Namespace> extends
                              | 'shadow'
                              | 'filter'
                        ? string | TxShadowValue
                        : TxNamespaceValueKind<
                                Schema,
                                Namespace
                            > extends 'easing'
                          ? string | TxCubicBezierValue
                          : TxNamespaceValueKind<Schema, Namespace> extends
                                  | 'font-weight'
                                  | 'line-height'
                                  | 'length-or-number'
                                  | 'number-or-percentage'
                            ? string | number
                            : TxNamespaceValueKind<
                                    Schema,
                                    Namespace
                                > extends 'css-value'
                              ?
                                    | string
                                    | number
                                    | TxShadowValue
                                    | TxCubicBezierValue
                                    | TxFontFamilyValue
                              : string)

/**
 * One side of a `[light, dark]` pair: one value of the namespace's kind, as the compiler reads a side (a string, a
 * number, a reference, `tx.css.shadow()`, `tx.css.cubicBezier()` or `{ family }`), never the structured text form,
 * which is shared by both modes (the compiler's TX1001).
 */
export type TxModeSideValue<
    Schema extends TxSchema,
    Namespace extends PropertyKey,
    EntryId extends TxEntry,
> = Exclude<
    TxNamespaceScalar<Schema, Namespace, EntryId>,
    TxStructuredTextValue
>

export type TxThemeLeafValue<
    Schema extends TxSchema,
    Namespace extends PropertyKey,
    EntryId extends TxEntry,
> =
    TxNamespaceExposure<Schema, Namespace> extends 'runtime'
        ?
              | TxNamespaceScalar<Schema, Namespace, EntryId>
              | readonly [
                    light: TxModeSideValue<Schema, Namespace, EntryId>,
                    dark: TxModeSideValue<Schema, Namespace, EntryId>,
                ]
        : TxNamespaceScalar<Schema, Namespace, EntryId>

export type TxNamespaceCapability<
    Schema extends TxSchema,
    Namespace extends PropertyKey,
> =
    // One namespace's capability, or `unknown`: an indexed access, never `keyof` the capabilities, so a request does not
    // build the union of every namespace name.
    (Schema['ThemeNamespaceCapabilities'] & {
        readonly [name: string]: unknown
    })[Namespace & string]

export type TxNamespaceValueKind<
    Schema extends TxSchema,
    Namespace extends PropertyKey,
> =
    TxNamespaceCapability<Schema, Namespace> extends {
        readonly valueKind: infer ValueKind extends string
    }
        ? ValueKind
        : 'css-value'

export type TxNamespaceExposure<
    Schema extends TxSchema,
    Namespace extends PropertyKey,
> =
    TxNamespaceCapability<Schema, Namespace> extends {
        readonly exposure: infer Exposure extends
            | 'runtime'
            | 'build-static'
            | 'resource'
    }
        ? Exposure
        : 'runtime'

export type TxThemeTreeValues<
    Tree,
    Schema extends TxSchema,
    Namespace extends PropertyKey,
    EntryId extends TxEntry,
> = {
    readonly [Key in keyof Tree]: Tree[Key] extends TxTokenSlot
        ? TxThemeLeafValue<Schema, Namespace, EntryId>
        : Tree[Key] extends Readonly<Record<string, unknown>>
          ? TxThemeTreeValues<Tree[Key], Schema, Namespace, EntryId>
          : never
}

export type TxCompleteThemeValues<
    Contract,
    EntryId extends TxEntry = TxEntry,
    Schema extends TxSchema = DefaultTxSchema,
> = {
    readonly [Namespace in keyof TxContractShape<Contract>]: TxThemeTreeValues<
        TxContractShape<Contract>[Namespace],
        Schema,
        Namespace,
        EntryId
    >
}

export type TxDeepPartialTheme<Value> = Value extends readonly [
    infer Light,
    infer Dark,
]
    ? readonly [Light, Dark]
    : Value extends Readonly<Record<string, unknown>>
      ? { readonly [Key in keyof Value]?: TxDeepPartialTheme<Value[Key]> }
      : Value

export interface TxThemeFamily<
    Contract = TxTokenContract,
    EntryId extends TxEntry = TxEntry,
> {
    readonly [txThemeFamilyBrand]: {
        readonly contract: Contract
        readonly entryId: TxEntryName<EntryId>
    }
    readonly defaultMode: TxThemeMode
    attrs(preference?: TxThemeMode): Readonly<{ 'data-tx-mode': TxThemeMode }>
}

export interface TxThemeOverride<
    Family = TxThemeFamily,
    EntryId extends TxEntry = TxEntry,
> {
    readonly [txThemeOverrideBrand]: {
        readonly family: Family
        readonly entryId: TxEntryName<EntryId>
    }
    attrs(): Readonly<{ 'data-tx-theme-override': string }>
}

export type TxThemeBuilder<
    Contract,
    Schema extends TxSchema,
    EntryId extends TxEntry,
> = (
    refs: Contract & { readonly native: Schema['NativeSurface'] }
) => TxCompleteThemeValues<Contract, EntryId, Schema>
