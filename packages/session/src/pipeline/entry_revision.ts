import type {
    EntryProgram,
    ModuleLinks,
    PackageTokenNames,
    ThemeFamilyView,
    ThemeLocator,
} from '@tailwind-x/compiler'
import type { ModuleAnalysis } from '@tailwind-x/frontend'
import type {
    CatalogueSummary,
    ReadEntry,
    SourceEntry,
    ThemeProjection,
    ThemeSurface,
    TxDiagnostic,
    TxTrustConfig,
} from '@tailwind-x/model'

import type { ObservedResolutionRead } from './module_graph.ts'

/** What the pipeline needs of one configured entry. */
export interface EntrySpec {
    readonly id: string
    /** The entry's Tailwind CSS file, absolute. */
    readonly css: string
    readonly sources: readonly string[]
    readonly exclude: readonly string[]
    readonly cssCandidates: readonly string[]
    readonly tailwindAutoSource: boolean
    /** The CSS output, absolute. */
    readonly output: string
    /** A host's explicit files (`sourceFiles`), absolute: they replace `sources` and `exclude`. */
    readonly files?: readonly string[]
    /** Linked TX packages: the entry's specifiers (absent: none), and the project's trust settings. */
    readonly packages?: readonly string[]
    readonly trust?: TxTrustConfig
    /** The entry's `theme` locator (`module#export`, the module relative to the project root) and where the config writes it: its root Theme Family. */
    readonly theme?: ThemeLocator
    /** `strict.disableArbitraryLiteral`: a direct arbitrary literal is TX1208 (absent: allowed). */
    readonly disableArbitraryLiteral?: boolean
    /** `dynamicValues.mode` (absent: `css-variable`). */
    readonly dynamicValues?: 'css-variable' | 'forbid'
    /** `build.minify`: the CSS file a one-shot build writes is minified (absent: as Tailwind prints it). */
    readonly minify?: boolean
}

/** One entry's result of a build (architecture §3.1 D5, D6 before commit). */
export interface EntryRevision {
    readonly spec: EntrySpec
    readonly tailwind: { readonly version: string }
    readonly summary: CatalogueSummary
    readonly program: EntryProgram
    /** The entry's theme projection (empty for a tokenless entry) and the composed state's theme surface. */
    readonly projection: ThemeProjection
    /** Every Theme Family the theme pass resolved, with its values (`tx inspect-theme`). */
    readonly themes: readonly ThemeFamilyView[]
    readonly surface: ThemeSurface
    /** The texts of the entry's module files, by absolute path: what `transform` edits. */
    readonly texts: ReadonlyMap<string, string>
    readonly modules: ReadonlyMap<string, ModuleAnalysis>
    /** Each module's resolved imports (specifier → file, `null` outside the project). */
    readonly links: ModuleLinks
    /** Admission and resolution evidence, including modules read only to establish ownership. */
    readonly routing: {
        readonly files: readonly string[]
        readonly modules: ReadonlyMap<string, ModuleAnalysis>
        readonly paths: ModuleLinks
    }
    /** Every candidate the CSS was built for: handle classes ∪ Oxide's ∪ `cssCandidates`. */
    readonly candidates: readonly string[]
    /** Every file the revision is a function of, absolute: its module files, the files Oxide scans, its state's reads. */
    readonly inputs: ReadonlySet<string>
    /** The state's read entries other than variables (paths relative to the root, with digests). */
    readonly reads: readonly ReadEntry[]
    readonly resolutionReads: readonly ObservedResolutionRead[]
    /** The entry CSS's `@source` entries. */
    readonly sources: readonly SourceEntry[]
    /** The entry's files besides its modules (Oxide reads them itself), absolute. */
    readonly others: readonly string[]
    readonly css: string
    readonly diagnostics: readonly TxDiagnostic[]
    /** The linked packages the entry used, and every package file it read, absolute. */
    readonly linked: {
        readonly packages: readonly {
            readonly name: string
            readonly version: string
            /** The installed package's directory. */
            readonly root: string
            /** The package's index, absolute: its commit point, the one file of the package a host watches. */
            readonly index: string
        }[]
        readonly files: readonly string[]
        /** The names `tx.packageTokens()` accepts in this entry, by package (typegen's `packageTokens`). */
        readonly tokens: readonly PackageTokenNames[]
    }
}
