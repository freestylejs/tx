/** Style inputs: composable values, the style node of a schema, and Style Contracts. */
import type {
    txCertifiedStyleBrand,
    txEntryBrand,
    txInferBrand,
} from './brands.ts'
import type {
    ActiveProjectOrigin,
    DefaultTxSchema,
    ProjectEntries,
    ProjectEntry,
    TxContractEntry,
    TxEntry,
    TxLibraryContract,
    TxSchema,
    __tx_types_missing__run_tx_prepare__,
    __tx_types_missing__run_tx_prepare__Schema,
} from './project.ts'
import type {
    TxOneOrMany,
    TxPackageTokenShapes,
    TxRawCandidate,
    TxStyleHandle,
    TxNamespaceCapability,
    TxTokenTree,
    TxVariableBinding,
    TxVariantKey,
} from './values.ts'

export type TxComposableInput<EntryId extends TxEntry> =
    | TxStyleHandle<EntryId>
    | false
    | null
    | undefined
    | readonly TxComposableInput<EntryId>[]

export type TxResolvableInput<EntryId extends TxEntry> =
    | TxStyleHandle<EntryId>
    | TxVariableBinding<EntryId>
    | false
    | null
    | undefined
    | readonly TxResolvableInput<EntryId>[]

/** A requirement is covered only when all its cells are covered by the union of the keys. */
type TxAdmittedSignatures<Requirements, Covered> = {
    [Signature in keyof Requirements]: [Requirements[Signature]] extends [
        Covered,
    ]
        ? Signature
        : never
}[keyof Requirements]

type TxContractProperties<Properties, Signatures> = {
    readonly [
        Key in keyof Properties as Extract<
            keyof Properties[Key],
            Signatures
        > extends never
            ? never
            : Key
    ]?: TxOneOrMany<Properties[Key][Extract<keyof Properties[Key], Signatures>]>
}

/** Read the admission tables only for contracts, not each ordinary schema lookup. */
export type TxContractAllowedProperties<
    Schema extends TxSchema,
    Keys extends readonly string[],
> = Schema extends {
    readonly ContractCoverage: infer Coverage
    readonly ContractRequirements: infer Requirements
    readonly ContractProperties: infer Properties
}
    ? TxContractProperties<
          Properties,
          TxAdmittedSignatures<
              Requirements,
              Coverage[Extract<Keys[number], keyof Coverage>]
          >
      >
    : {}

/**
 * A known variant a contract style may use: one that targets the element
 * itself. Every condition is allowed.
 */
export type TxSelfTargetedVariant<
    Schema extends TxSchema,
    Key extends keyof Schema['KnownVariants'],
> = Schema['KnownVariants'][Key] extends {
    readonly targets: infer Targets extends readonly string[]
}
    ? Targets[number] extends 'self'
        ? Key
        : never
    : never

export type TxContractKnownVariants<
    Schema extends TxSchema,
    EntryId extends TxEntry,
    Keys extends readonly string[],
> = {
    readonly [
        Key in keyof Schema['KnownVariants'] as TxSelfTargetedVariant<
            Schema,
            Key
        >
    ]?: TxContractStyleNode<Schema, EntryId, Keys>
}

export type TxContractStyleNode<
    Schema extends TxSchema,
    EntryId extends TxEntry,
    Keys extends readonly string[],
> = TxContractAllowedProperties<Schema, Keys> &
    TxContractKnownVariants<Schema, EntryId, Keys> & {
        readonly [K in TxVariantKey<string, EntryId>]?: TxContractStyleNode<
            Schema,
            EntryId,
            Keys
        >
    }

/** `Value`, or the marker naming `tx prepare` while the types are missing. */
export type TxPrepared<
    Schema extends TxSchema,
    Value,
> = Schema extends __tx_types_missing__run_tx_prepare__Schema
    ? __tx_types_missing__run_tx_prepare__
    : Value

/**
 * A type parameter's constraint, or any string while the types are missing,
 * so the argument reaches its `TxPrepared` parameter type, which names the
 * remedy, instead of failing against `never`.
 */
export type TxPreparedKey<
    Schema extends TxSchema,
    Constraint,
> = Schema extends __tx_types_missing__run_tx_prepare__Schema
    ? string
    : Constraint

/** The token shape a package exports under `Name`. */
export type TxPackageTokenShape<
    Schema extends TxSchema,
    Package,
    Name,
> = Package extends keyof TxPackageTokenShapes<Schema>
    ? Name extends keyof TxPackageTokenShapes<Schema>[Package]
        ? TxPackageTokenShapes<Schema>[Package][Name] extends infer Shape extends
              Readonly<Record<string, TxTokenTree>>
            ? Shape
            : never
        : never
    : never

/**
 * A token shape's top-level keys must be theme namespaces of the schema. Each written key is looked up in the
 * capabilities by itself: the schema's namespace union (a hundred names) is never built for one contract.
 */
export type TxThemeNamespaceKeys<
    Schema extends TxSchema,
    Shape,
> = Schema extends __tx_types_missing__run_tx_prepare__Schema
    ? Record<keyof Shape, __tx_types_missing__run_tx_prepare__>
    : {
          readonly [Key in keyof Shape]: TxNamespaceCapability<
              Schema,
              Key
          > extends { readonly exposure: string }
              ? unknown
              : never
      }

/**
 * A prepared style of the schema. Each key is a CSS property and holds the
 * classes that set it; a class that sets several properties goes under its
 * lead property, and `utilities` holds the classes that set none.
 *
 * Merge rule: last write wins, class by class (keys-and-merging §1). A later
 * write of a key replaces it whole, at the same path: its variants, and a
 * target other than the element. A later class also removes an earlier
 * class, in any key, that sets one of its CSS properties or helper
 * variables, unless it only narrows that class: then both stay and the
 * later class wins what it sets. A class is never split: an earlier class
 * that cannot keep all it sets is removed whole.
 *
 * The alias stays unconditional so an excess-property error prints this
 * short name instead of every generated key. The unprepared check is written
 * in `ProjectStyleInput`, which selects a marker-named alias: one alias
 * keeps the reference consumer within its type bound
 * (architecture I14).
 */
export type ProjectStyleNode<
    Schema extends TxSchema = DefaultTxSchema,
    EntryId extends TxEntry = TxEntry,
> = Schema['Properties'] & {
    /**
     * Classes that set no CSS property: group/peer markers, custom
     * properties nothing reads, verbatim-only project utilities. Each class
     * is its own key.
     */
    readonly utilities?: TxOneOrMany<
        | Schema['UnclassifiedUtilities']
        | TxGroupPeerMarker
        | TxRawCandidate<string, EntryId>
    >
    /**
     * A style written as an object (`tx.style`, a `tx.create` member,
     * `contract.style`) may be spread at any path: its written keys land
     * there, and later keys replace them. Any other value is TX1002 at build:
     * combine finished styles with tx.props(a, b) or tx.compose(a, b).
     */
    readonly [txEntryBrand]?: unknown
} & {
    readonly [
        K in keyof Schema['KnownVariants'] | TxVariantKey<string, EntryId>
    ]?: ProjectStyleNode<Schema, EntryId>
}

/**
 * A style input of an unprepared schema. Its name carries the remedy into
 * the excess-property diagnostic, while `ProjectStyleNode` stays short for
 * a prepared schema.
 */
export type __tx_types_missing__run_tx_prepare__StyleNode<
    Schema extends TxSchema,
    EntryId extends TxEntry,
> = ProjectStyleNode<Schema, EntryId>

export type ProjectStyleInput<
    Schema extends TxSchema,
    EntryId extends TxEntry,
> = Schema extends __tx_types_missing__run_tx_prepare__Schema
    ? __tx_types_missing__run_tx_prepare__StyleNode<Schema, EntryId>
    : ProjectStyleNode<Schema, EntryId>

/** Marks an element for `group-*` and `peer-*` variants; root of a style only. */
export type TxGroupPeerMarker =
    | 'group'
    | 'peer'
    | `group/${string}`
    | `peer/${string}`

export interface TxInferable<Value> {
    readonly [txInferBrand]: Value
}

/**
 * A Style Contract's config: the keys callers may set. A contract value
 * styles the element itself, under any condition.
 */
export interface TxStyleContractConfig<Schema extends TxSchema> {
    readonly keys: readonly [Schema['KeyName'], ...Schema['KeyName'][]]
}

export type TxStyleContractConfigKeys = 'keys'

export type TxNoExtraConfigKeys<
    Config extends object,
    Allowed extends PropertyKey,
> = keyof Config extends Allowed ? unknown : never

export type NormalizeStyleContractPolicy<
    Config extends TxStyleContractConfig<TxSchema>,
> = {
    readonly keys: Config['keys']
}

export type TxCertifiedStyleHandle<
    EntryId extends TxEntry,
    Name extends string,
    Policy,
    Origin extends string = ActiveProjectOrigin,
> = TxStyleHandle<TxContractEntry<EntryId, Origin>> & {
    readonly [txCertifiedStyleBrand]: (identity: {
        readonly name: Name
        readonly policy: Policy
    }) => {
        readonly name: Name
        readonly policy: Policy
    }
}

/** Any Style Contract's certified value: what `compose` keeps certified. */
export type TxAnyCertifiedStyle = {
    readonly [txCertifiedStyleBrand]: unknown
}

export type TxContractInput<Handle> =
    | Handle
    | false
    | null
    | undefined
    | readonly TxContractInput<Handle>[]

/**
 * A Style Contract. `Origin` is the package that declared it: a library's
 * declarations write their own package, which a consumer reads as another's.
 */
export interface TxStyleContract<
    Schema extends TxSchema,
    EntryId extends TxEntry,
    Name extends string,
    Policy,
    Origin extends string = ActiveProjectOrigin,
> extends TxInferable<
    TxContractInput<TxCertifiedStyleHandle<EntryId, Name, Policy, Origin>>
> {
    style(
        node: TxPrepared<
            Schema,
            TxContractNode<Schema, EntryId, Policy, Origin>
        >
    ): TxCertifiedStyleHandle<EntryId, Name, Policy, Origin>
}

export type TxPolicyNode<
    Schema extends TxSchema,
    EntryId extends TxEntry,
    Policy,
> = TxContractStyleNode<
    Schema,
    EntryId,
    Policy extends { readonly keys: readonly string[] } ? Policy['keys'] : never
>

/**
 * What a contract's `style` takes: for a library's contract of the project's
 * entry, a style any entry of the consumer can write, against that entry's
 * schema; for any other, a style of its own entry.
 */
export type TxContractNode<
    Schema extends TxSchema,
    EntryId extends TxEntry,
    Policy,
    Origin extends string,
> = EntryId extends ProjectEntry
    ? TxLibraryContract<Origin> extends false
        ? TxPolicyNode<Schema, EntryId, Policy>
        : [keyof ProjectEntries] extends [never]
          ? TxPolicyNode<Schema, EntryId, Policy>
          : {
                [
                    Entry in keyof ProjectEntries & string
                ]: ProjectEntries[Entry] extends infer EntrySchema extends
                    TxSchema
                    ? TxPolicyNode<EntrySchema, Entry, Policy>
                    : never
            }[keyof ProjectEntries & string]
    : TxPolicyNode<Schema, EntryId, Policy>

export type StaticNonEmptyLiteral<Value extends string> = string extends Value
    ? never
    : Value extends ''
      ? never
      : Value
