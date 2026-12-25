/**
 * The `tx.config.ts` schema (architecture §5): what an author writes (`TxConfigInput`) and what `normalizeConfig` returns
 * (`TxConfig`: one `defaultEntry`, an entry map, and the shared controls with every preset applied). The config is
 * data: the user-code host evaluates the file and hands the session its default export as plain JSON-like values.
 */

/** One entry: a Tailwind CSS entry, the sources it owns and the CSS file `tx build` writes. */
export interface TxEntryConfig {
    readonly css: string
    /** Finite source patterns owned by the entry. */
    readonly include: readonly string[]
    /** Patterns removed from the entry's source graph. */
    readonly exclude?: readonly string[]
    /** Linked TX packages: the shared list and the entry's own, as a stable exact union. */
    readonly packages: readonly string[]
    /** Complete candidates declared at the CSS boundary, shipped as written. */
    readonly cssCandidates?: readonly string[]
    /** Opt-in expansion of provider-resolved Tailwind `@source` patterns. */
    readonly tailwindAutoSource?: boolean
    /** Default `dist/<entry id>.css`. */
    readonly output: string
    /** A `module#export` locator that only disambiguates root Theme Families. */
    readonly theme?: string
}

export interface TxEntryInput {
    readonly css: string
    readonly include: readonly string[]
    readonly exclude?: readonly string[]
    readonly packages?: readonly string[]
    readonly cssCandidates?: readonly string[]
    readonly tailwindAutoSource?: boolean
    readonly output?: string
    readonly theme?: string
}

/** `strict`. `utilities`, `variants`, `contracts` and `duplicateTokenAuthority` only restate invariants. */
export interface TxStrictConfig {
    readonly utilities?: boolean
    readonly variants?: boolean
    readonly contracts?: boolean
    readonly duplicateTokenAuthority?: 'allow' | 'error'
    /** Direct Tailwind arbitrary literals stay enabled unless this is `true`. */
    readonly disableArbitraryLiteral?: boolean
}

export interface TxBuildConfig {
    readonly minify?: boolean
}

export interface TxTypegenConfig {
    readonly output?: string
    readonly splitByDomain?: boolean
    readonly documentation?: boolean
}

export type TxPackageTrustPolicy =
    | 'adapter-only'
    | 'allow-signed-packages'
    | 'allow-listed-packages'

/** A public key that authenticates linked packages. Private keys are never accepted here. */
export interface TxPackageSigningKeyConfig {
    readonly algorithm?: 'ed25519'
    /** PEM/SPKI public key material. */
    readonly publicKey: string
    /** The packages this key may sign; absent, every package. */
    readonly packages?: readonly string[]
}

export interface TxTrustConfig {
    readonly builtIn?: 'adapter-certified'
    readonly packages?: TxPackageTrustPolicy
    readonly packageAllowlist?: readonly string[]
    readonly packageSigningKeys?: Readonly<
        Record<string, TxPackageSigningKeyConfig>
    >
}

/** How `tx package` signs what it publishes. */
export interface TxPackagesPolicyConfig {
    readonly signing?: {
        readonly algorithm?: 'ed25519'
        readonly keyId: string
        readonly privateKeyFile: string
    }
}

/** What `tx package` writes: each target's out-dir, relative to the project root. */
export interface TxPackageConfig {
    /** The linked package (an index, shards and sidecars) that TX apps link. */
    readonly linked?: string
    /** Precompiled CSS and JavaScript for apps without TX. */
    readonly precompiled?: string
}

export interface TxDynamicValuesConfig {
    readonly mode?: 'css-variable' | 'forbid'
    /** Fixed: `tx`. */
    readonly namespace?: 'tx'
}

/** The controls every entry shares; presets hold only these. */
export interface TxSharedConfig {
    readonly presets?: readonly TxPresetInput[]
    readonly strict?: boolean | TxStrictConfig
    /** Linked TX packages of every entry. */
    readonly packages?: readonly string[]
    readonly packagesPolicy?: TxPackagesPolicyConfig
    readonly build?: TxBuildConfig
    readonly typegen?: TxTypegenConfig
    readonly trust?: TxTrustConfig
    readonly dynamicValues?: TxDynamicValuesConfig
}

/** Shared configuration applied before the project's own values. Presets never own entries. */
export type TxPresetInput = TxSharedConfig

/** The project's own controls: a preset never holds them. */
export interface TxProjectConfig {
    /** The targets `tx package` writes; it needs at least one. */
    readonly package?: TxPackageConfig
}

/** What `tx.config.ts` exports: an `entries` map and shared project controls. */
export type TxConfigInput = TxSharedConfig &
    TxProjectConfig & {
        readonly defaultEntry?: string
        readonly entries: Readonly<Record<string, TxEntryInput>>
    }

/** The normalized config: presets applied, every entry complete. */
export interface TxConfig
    extends Omit<TxSharedConfig, 'presets'>, TxProjectConfig {
    readonly defaultEntry: string
    readonly entries: Readonly<Record<string, TxEntryConfig>>
}
