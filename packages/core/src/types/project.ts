/**
 * The project the types read: its schema (`.tx/env.d.ts` fills `Project`), its entries, and the marker that names
 * `tx prepare` while the generated types are missing.
 */
/** A theme's colour mode. */
export type TxThemeMode = 'light' | 'dark' | 'system'

/** What `tx.props()` returns: the class string, and the custom properties of variable bindings when there are any. */
export interface TxResolvedProps {
    readonly className: string
    readonly style?: Readonly<Record<`--${string}`, string | number>>
}

export interface TxSchema {
    readonly Properties: object
    /** Each variant key, valued by what it targets and in which contexts. */
    readonly KnownVariants: object
    /** The keys `tx.css.variable` accepts. */
    readonly DynamicKeys: string
    /** Every key a style object may set (keys-and-merging §3.5). */
    readonly KeyName: string
    /**
     * Each namespace, by its contract group, valued by `{ exposure, valueKind }` (`TxNamespaceCapability` reads one).
     * Typed `object` here: checking a schema against a record of every namespace would build a type per namespace on
     * every request that reads the schema.
     */
    readonly ThemeNamespaceCapabilities: object
    readonly UnclassifiedUtilities: string
    /** Required since typegen plants `NativeSurface` into every GeneratedSchema. */
    readonly NativeSurface: object
}

export interface Project {}

/**
 * What a style is typed as before `tx prepare` has generated the project's
 * types. Its name is the remedy, so the first error a fresh clone shows,
 * `__tx_types_missing__run_tx_prepare__StyleNode<ProjectSchema, ProjectEntry>`,
 * says what to run.
 */
export interface __tx_types_missing__run_tx_prepare__ {
    readonly __tx_types_missing__run_tx_prepare__?: never
}

/**
 * The schema of an unprepared project. Its name keeps the remedy in the
 * excess-property diagnostic, which prints `ProjectStyleNode` and this
 * argument instead of expanding every generated key.
 */
export interface __tx_types_missing__run_tx_prepare__Schema extends TxSchema {
    readonly Properties: {
        readonly __tx_types_missing__run_tx_prepare__: never
    }
    readonly KnownVariants: {}
    readonly DynamicKeys: never
    readonly KeyName: never
    readonly ThemeNamespaceCapabilities: {}
    readonly UnclassifiedUtilities: never
    readonly NativeSurface: {}
}

export type ActiveProjectSchema = Project extends {
    readonly schema: infer Schema extends TxSchema
}
    ? Schema
    : __tx_types_missing__run_tx_prepare__Schema

/**
 * The active project's schema, by name. A library's emitted declarations
 * name this interface instead of the generated schema file, which is not
 * published, so a consumer reads them against its own prepared schema.
 */
export interface ProjectSchema extends ActiveProjectSchema {}

export type ActiveProjectEntry = Project extends {
    readonly entryId: infer EntryId extends string
}
    ? EntryId
    : '__tx_unprepared__'

export declare const txProjectEntryBrand: unique symbol

/**
 * The active project's entry, by name. A library's emitted declarations name
 * this interface instead of the producer's entry, so a consumer reads them
 * against its own entries.
 */
export interface ProjectEntry {
    readonly [txProjectEntryBrand]: true
}

/** Every entry of the active project, with its schema; `tx prepare` adds each. */
export interface ProjectEntries {}

/** An entry slot: an entry's name, or the project's entry by name. */
export type TxEntry = string | ProjectEntry

/**
 * The entry a slot names. The project's entry is its default entry, as the
 * root `@tailwind-x/core` import is, so a project's entries never mix.
 */
export type TxEntryName<EntryId extends TxEntry> = EntryId extends ProjectEntry
    ? ActiveProjectEntry
    : EntryId

/**
 * An entry as types write it: the default entry is always `ProjectEntry`,
 * any other entry its name. So the root import, the default entry's
 * generated facade, its generated declarations and a library's declarations
 * agree on one type.
 */
export type TxEntrySlot<EntryId extends TxEntry> = EntryId extends ProjectEntry
    ? ProjectEntry
    : EntryId extends ActiveProjectEntry
      ? ProjectEntry
      : EntryId

export type ProjectEntryName = [keyof ProjectEntries] extends [never]
    ? ActiveProjectEntry
    : keyof ProjectEntries & string

/** The package a project's own Style Contracts come from; `tx prepare` sets it. */
export type ActiveProjectOrigin = Project extends {
    readonly origin: infer Origin extends string
}
    ? Origin
    : ''

/** Whether a Style Contract comes from another package: a library's. */
export type TxLibraryContract<Origin extends string> = [Origin] extends [
    ActiveProjectOrigin,
]
    ? [ActiveProjectOrigin] extends [Origin]
        ? false
        : true
    : true

/**
 * The entries a Style Contract takes a style of. A library's contract of the
 * project's entry, as a consumer reads it, takes one of every entry of the
 * consumer; any other contract, the project's own included, one of its own
 * entry.
 */
export type TxContractEntry<
    EntryId extends TxEntry,
    Origin extends string,
> = EntryId extends ProjectEntry
    ? TxLibraryContract<Origin> extends true
        ? TxEntrySlot<ProjectEntryName>
        : EntryId
    : EntryId

export interface DefaultTxSchema extends TxSchema {
    readonly Properties: { readonly [key: string]: string }
    readonly KnownVariants: {}
    readonly DynamicKeys: string
    readonly KeyName: string
    readonly ThemeNamespaceCapabilities: Readonly<
        Record<
            string,
            { readonly exposure: 'runtime'; readonly valueKind: 'css-value' }
        >
    >
    readonly UnclassifiedUtilities: string
    readonly NativeSurface: {}
}
