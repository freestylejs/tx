/**
 * Test support: real sources through the frontend (`analyzeModule`), then the entry compiler, with a fact table
 * standing for the host. The session's two prefetch rounds (`writtenCandidates`, then `materializedCandidates` over
 * their facts) run first, as in a build, so a class the prefetch misses fails the compile. The theme pass runs before
 * them over the Level 1 surface, and the state's composed surface is `SURFACE` unless a test gives another. The
 * variables' namespace and the backing variables' scope are `app`; the project root is `/project`.
 */
import { analyzeModule, type ModuleAnalysis } from '@tailwind-x/frontend'
import type {
    ThemeProjection,
    ThemeSurface,
    TxDiagnostic,
} from '@tailwind-x/model'
import {
    type ArbitraryLiterals,
    applyEdits,
    EntryCompiler,
    type EntryProgram,
    type LinkedThemes,
    materializedCandidates,
    type PackageContracts,
    PackageThemes,
    type StateFacts,
    type ThemeLocator,
    ThemePass,
    themeScope,
    writtenCandidates,
} from '../../index.ts'
import { type FactSpec, STATE, SURFACE, TableFacts } from './program.ts'

export interface CompileOptions {
    /** The Level 1 surface the theme pass reads (default `SURFACE`). */
    readonly surface?: ThemeSurface
    /** The composed state's surface the entry compiler reads (default: the Level 1 surface). */
    readonly composed?: ThemeSurface
    /** The state's theme prefix (default none). */
    readonly prefix?: string | null
    /** The configured packages' Style Contracts (a test double answering from a fixed list). */
    readonly packages?: PackageContracts
    /** The linked packages' portable themes, rebound by `PackageThemes` for the theme pass and the compile. */
    readonly linked?: readonly LinkedThemes[]
    /** `strict.disableArbitraryLiteral`: the bracketed parts the host's parse gives each written class (TX1208). */
    readonly arbitrary?: ArbitraryLiterals
    /** `dynamicValues.mode` (default `css-variable`). */
    readonly dynamicValues?: 'css-variable' | 'forbid'
    /** The entry's `theme` locator (default none). */
    readonly locator?: ThemeLocator
}

export interface CompiledSources {
    readonly program: EntryProgram
    /** The diagnostics' codes, in program order. */
    readonly codes: readonly string[]
    /** What the prefetch asked for. */
    readonly prefetched: readonly string[]
    /** The bundles the prefetch asked the order of. */
    readonly bundles: readonly (readonly string[])[]
    /** The compiled text of one file. */
    out(file: string): string
    /** The theme pass's projection and diagnostics. */
    readonly theme: ThemeProjection
    readonly themeDiagnostics: readonly TxDiagnostic[]
    /** Every code: the theme pass's, then the compile's. */
    readonly allCodes: readonly string[]
}

/** Compiles `sources` as one entry; every module may import every other one as `./<file>`. */
export function compileSources(
    sources: Readonly<Record<string, string>>,
    facts: Readonly<Record<string, FactSpec>>,
    options: CompileOptions = {}
): CompiledSources {
    const modules = new Map<string, ModuleAnalysis>(
        Object.entries(sources).map(([file, text]) => [
            file,
            analyzeModule(text, { fileName: file }),
        ])
    )
    const links = new Map(
        [...modules.keys()].map((file) => [
            file,
            new Map([...modules.keys()].map((other) => [`./${other}`, other])),
        ])
    )
    const table = new TableFacts(facts)
    const namespace = 'app'
    const scope = themeScope(null, 'app')
    const surface = options.surface ?? SURFACE
    const prefix = options.prefix ?? null
    const packageThemes =
        options.linked === undefined
            ? undefined
            : new PackageThemes(options.linked)
    const tokens = packageThemes ? { packageTokens: packageThemes } : {}
    const pass = new ThemePass({
        entry: 'app',
        modules,
        links,
        surface: { ...surface, prefix },
        scope,
        root: '/project',
        ...(packageThemes ? { packages: packageThemes } : {}),
        ...(options.locator ? { locator: options.locator } : {}),
    }).project()
    const theme = pass.projection
    const state: StateFacts = {
        ...STATE,
        prefix,
        theme: options.composed ?? { ...surface, prefix },
    }
    const packages = options.packages
    const written = writtenCandidates({
        modules,
        links,
        state,
        theme,
        ...(packages ? { packages } : {}),
        ...tokens,
    })
    for (const candidate of written.candidates) table.fact(candidate)
    table.ask(written.bundles)
    const materialized = materializedCandidates({
        modules,
        links,
        state,
        facts: table,
        namespace,
        theme,
        ...(packages ? { packages } : {}),
        ...tokens,
    })
    for (const candidate of materialized.candidates) table.fact(candidate)
    table.ask(materialized.bundles)
    const prefetched = [
        ...new Set([...written.candidates, ...materialized.candidates]),
    ]
    const program = new EntryCompiler({
        entry: 'app',
        modules,
        links,
        facts: table,
        state,
        namespace,
        theme,
        scope,
        root: '/project',
        ...(packages ? { packages } : {}),
        ...tokens,
        ...(options.arbitrary ? { arbitrary: options.arbitrary } : {}),
        ...(options.dynamicValues
            ? { dynamicValues: options.dynamicValues }
            : {}),
    }).compile()
    return {
        program,
        codes: program.diagnostics.map((diagnostic) => diagnostic.code),
        prefetched,
        bundles: [...written.bundles, ...materialized.bundles],
        out(file) {
            const compiled = program.files.get(file)!
            return applyEdits(sources[file]!, compiled.edits, compiled.runtime)
        },
        theme,
        themeDiagnostics: pass.diagnostics,
        allCodes: [
            ...pass.diagnostics.map((diagnostic) => diagnostic.code),
            ...program.diagnostics.map((diagnostic) => diagnostic.code),
        ],
    }
}
