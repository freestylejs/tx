import type { ModuleAnalysis, Range, TxCall } from '@tailwind-x/frontend'
import {
    compareUtf8,
    directionGroupOf,
    isKeyName,
    KeyAdmission,
    type ThemeProjection,
    type TxDiagnostic,
} from '@tailwind-x/model'
import type { MergeAssignment } from '@tailwind-x/runtime/merge'
import type { PackageContracts } from './package_contracts.ts'
import type { PackageTokens } from './package_tokens.ts'
import { Designator, type ModuleLinks } from './designator.ts'
import { AppliedClasses } from './applied_classes.ts'
import { ArbitraryLiteralCheck } from './arbitrary_literals.ts'
import { ModuleDiagnostics } from './diagnostics.ts'
import { type EvidenceRow, EvidenceSink } from './evidence.ts'
import type { ArbitraryLiterals, FactSource, StateFacts } from './facts.ts'
import { ItemMaterializer } from './items.ts'
import {
    type HandleSource,
    type LinkedValue,
    ModuleLinker,
} from './module_linker.ts'
import { RawUses } from './raw_uses.ts'
import {
    type Edit,
    handleLiteral,
    OwnedEditTree,
    survivingReferences,
    RUNTIME_ORDER,
    type RuntimeModule,
} from './residual.ts'
import { RecipeCompiler } from './recipe_compiler.ts'
import { SiteCompiler } from './site_compiler.ts'
import { StyleBuilder } from './style_builder.ts'
import { StyleProblems } from './style_problems.ts'
import { type CompiledStyle, StyleInventory } from './style_inventory.ts'
import type { ForeignReferences } from './entry_ownership.ts'
import { StyleWalker } from './style_walk.ts'
import { ThemeChecks, ThemeResiduals } from './themes/theme_checks.ts'
import { TokenReferences } from './themes/token_refs.ts'
import {
    cssVariableName,
    VariableDeclarations,
    VariableRoots,
} from './variables.ts'

/** One entry's program (architecture §10.4): the input of the emitters and typegen. */
export interface EntryProgram {
    readonly entry: string
    /** Every class a handle of the entry carries, first-met order (modules in UTF-8 path order). */
    readonly candidates: readonly string[]
    readonly files: ReadonlyMap<string, FileProgram>
    readonly diagnostics: readonly TxDiagnostic[]
}

export interface FileProgram {
    readonly edits: readonly Edit[]
    /**
     * The module's style expressions this entry compiles: each `tx.*` call (the analysis's owned ranges) and each
     * `contract.style()` call whose receiver is a Style Contract, sorted and united. Tailwind's scan reads the module
     * with these blanked, so a class TX compiles is never read again as a raw class.
     */
    readonly owned: readonly Range[]
    /** Named static values for inspection, including empty styles and compositions. */
    readonly styles: readonly CompiledStyle[]
    /** Where the module's styles were written (session reference B): one row per lowered class. */
    readonly evidence: readonly EvidenceRow[]
    /** Every class the module's residual carries (`AppliedClasses`), UTF-8 order: what its package CSS ships. */
    readonly classes: readonly string[]
    /**
     * Those of the classes that have a key, with it, `[key, class]`, UTF-8 order (a linked shard): the bare key of
     * the class's fact, which a consumer's Tailwind must give it too (TX1605). A variant never changes a class's key.
     */
    readonly assignments: readonly (readonly [key: string, candidate: string])[]
    /** The runtime modules the transformed module imports (I13), the merge first. */
    readonly runtime: readonly RuntimeModule[]
    readonly diagnostics: readonly TxDiagnostic[]
}

export interface EntryInput {
    readonly entry: string
    readonly modules: ReadonlyMap<string, ModuleAnalysis>
    readonly links: ModuleLinks
    readonly facts: FactSource
    readonly state: StateFacts
    /** The variables' namespace (`variableNamespace`): the package name, else the entry id. */
    readonly namespace: string
    /** The entry's theme projection (`ThemePass`), loaded with the state: token references and post-load checks read it. */
    readonly theme: ThemeProjection
    /** The backing variables' scope. */
    readonly scope: string
    /** The project root: override ids are relative to it. */
    readonly root: string
    /** The configured packages' Style Contracts; absent, an import outside the entry is never a contract. */
    readonly packages?: PackageContracts
    /** The linked packages' Token Contracts for `tx.packageTokens()`; the theme pass's `PackageThemes`. */
    readonly packageTokens?: PackageTokens
    readonly foreign?: ForeignReferences
    /** `strict.disableArbitraryLiteral`: Tailwind's parse of the written classes, so an arbitrary one is TX1208; absent: allowed. */
    readonly arbitrary?: ArbitraryLiterals
    /** `dynamicValues.mode`: under `forbid` every `tx.css.variable()` is TX1305; absent: `css-variable`. */
    readonly dynamicValues?: 'css-variable' | 'forbid'
}

/** Compiles one entry: handles, use sites, residual edits and the candidate union. */
export class EntryCompiler implements HandleSource {
    readonly #input: EntryInput
    readonly #diagnostics = new Map<string, ModuleDiagnostics>()
    readonly #linker: ModuleLinker
    readonly #builder: StyleBuilder
    readonly #evidence = new EvidenceSink()
    readonly #rawUses: RawUses
    readonly #variables: VariableDeclarations
    readonly #designator: Designator
    readonly #themeChecks: ThemeChecks
    readonly #themeResiduals: ThemeResiduals

    constructor(input: EntryInput) {
        this.#input = input
        const designator = new Designator(
            input.modules,
            input.links,
            input.packages,
            input.packageTokens,
            input.foreign
        )
        this.#designator = designator
        const roots = new VariableRoots(input.state, input.facts)
        this.#rawUses = new RawUses(designator)
        this.#linker = new ModuleLinker(designator, this)
        this.#variables = new VariableDeclarations(input.namespace, roots)
        this.#themeChecks = new ThemeChecks(
            input.state,
            input.theme,
            input.namespace,
            input.scope
        )
        this.#themeResiduals = new ThemeResiduals(input.root)
        const items = new ItemMaterializer(
            designator,
            input.state,
            roots,
            input.namespace,
            new TokenReferences(input.state, input.facts, input.theme)
        )
        this.#builder = new StyleBuilder(
            input.facts,
            input.state,
            new StyleWalker(designator, input.state),
            items,
            new StyleProblems(
                input.facts,
                input.state,
                items,
                (module) => input.modules.get(module)?.facade?.locals[0] ?? 'tx'
            ),
            (module) => this.#moduleDiagnostics(module),
            this.#evidence,
            input.arbitrary === undefined
                ? null
                : new ArbitraryLiteralCheck(input.arbitrary)
        )
    }

    compile(): EntryProgram {
        const compiled = new Map<
            string,
            {
                readonly edits: readonly Edit[]
                readonly owned: readonly Range[]
                readonly runtime: readonly RuntimeModule[]
                readonly applied: AppliedClasses
            }
        >()
        const candidates = new Set<string>()
        const paths = [...this.#input.modules.keys()].sort(compareUtf8)
        for (const path of paths) {
            const analysis = this.#input.modules.get(path)!
            const diagnostics = this.#moduleDiagnostics(path)
            // The contract values this compile certifies: TX's own, like its `tx.*` calls (`FileProgram.owned`).
            const certified: Range[] = []
            const runtime = new Set<RuntimeModule>()
            const applied = new AppliedClasses()
            const sites = new SiteCompiler(
                path,
                this.#linker,
                this.#input.namespace,
                diagnostics,
                applied
            )
            const recipes = new RecipeCompiler(
                path,
                this.#linker,
                diagnostics,
                applied
            )
            for (const call of analysis.calls)
                if (call.method === 'variable') {
                    if (this.#input.dynamicValues === 'forbid') {
                        diagnostics.add(
                            'TX1305',
                            'dynamicValues.mode is "forbid": this entry takes no tx.css.variable().',
                            call.range,
                            {
                                suggestedResolution:
                                    'Use a class or a token, or set dynamicValues.mode: "css-variable" in tx.config.ts.',
                            }
                        )
                        continue
                    }
                    this.#variables.check(path, call, diagnostics)
                    this.#themeChecks.variable(call, diagnostics)
                } else if (call.method === 'defineTokens')
                    this.#themeChecks.contract(call, diagnostics)
            const lower = (call: TxCall): Edit | null => {
                if (
                    call.method === 'props' ||
                    call.method === 'className' ||
                    call.method === 'compose'
                ) {
                    const site = sites.compile(call)
                    if (site.runtime) runtime.add('merge')
                    return site.edit
                }
                if (call.method === 'recipe' || call.method === 'slotRecipe') {
                    runtime.add('recipe')
                    return recipes.compile(call)
                }
                if (call.method === 'defineStyleContract') {
                    this.#checkContract(call, diagnostics)
                    // A contract certifies at build time; at run time it is an empty object (typeof and re-export).
                    return { range: call.range, parts: ['{}'] }
                }
                if (
                    call.method === 'defineTokens' ||
                    call.method === 'packageTokens'
                ) {
                    // A Token Contract is compile-only: at run time an empty object (typeof and re-export).
                    return { range: call.range, parts: ['{}'] }
                }
                if (call.method === 'createTheme') {
                    runtime.add('theme')
                    return {
                        range: call.range,
                        parts: [this.#themeResiduals.family(call)],
                    }
                }
                if (call.method === 'createThemeOverride') {
                    runtime.add('theme')
                    return {
                        range: call.range,
                        parts: [this.#themeResiduals.override(path, call)],
                    }
                }
                if (call.method === 'contractStyle') {
                    const value = this.#linker.resolve(path, {
                        kind: 'call',
                        call: call.id,
                        range: call.range,
                    })
                    // A receiver that is no Style Contract leaves the call as written: it is not TX's.
                    if (value.kind !== 'handle') return null
                    for (const problem of call.problems)
                        diagnostics.add(
                            problem.code,
                            problem.message,
                            problem.range
                        )
                    applied.note(value.bundles)
                    certified.push(call.range)
                    return {
                        range: call.range,
                        parts: [handleLiteral(value.bundles)],
                    }
                }
                const value = this.#linker.resolve(path, {
                    kind: 'call',
                    call: call.id,
                    range: call.range,
                })
                return {
                    range: call.range,
                    parts: [this.#literalOf(value, applied)],
                }
            }
            const tree = new OwnedEditTree([
                ...analysis.calls.map((call) => ({
                    range: call.range,
                    lower: () => lower(call),
                })),
                ...(analysis.facade?.ranges ?? []).map((range) => ({
                    range,
                    lower: () => ({ range, parts: [] }),
                })),
                ...strayOwned(analysis).map((range) => ({
                    range,
                    lower: () => ({ range, parts: ['undefined'] }),
                })),
            ])
            const edits = tree.lower()
            for (const range of survivingReferences(
                analysis.facade?.references ?? [],
                edits
            ))
                diagnostics.add(
                    'TX1003',
                    'A compiler-owned facade reference cannot survive in a runtime expression.',
                    range
                )
            // Handles nested in use sites and unused ones still count: build every style.
            for (const call of analysis.calls)
                if (
                    call.method === 'style' ||
                    call.method === 'create' ||
                    call.method === 'contractStyle'
                )
                    for (const bundles of this.#bundlesOf(path, call))
                        for (const assignment of bundles)
                            for (const value of assignment[1])
                                candidates.add(value[0])
            compiled.set(path, {
                edits,
                owned: ownedRanges(analysis.owned, certified),
                runtime: RUNTIME_ORDER.filter((name) => runtime.has(name)),
                applied,
            })
            this.#rawUses.check(path, analysis, diagnostics)
            for (const use of analysis.contractUses)
                if (
                    this.#designator.designate(path, use.contract).kind ===
                    'contract'
                )
                    diagnostics.add(use.code, use.message, use.range, {
                        suggestedResolution:
                            'Declare `const value = contract.style({...})` at the top level of the module and use value here.',
                    })
        }
        // A spread style's diagnostics land in its own module while another module builds: collect them last.
        const files = new Map<string, FileProgram>()
        const inventory = new StyleInventory(this.#linker)
        for (const [path, { edits, owned, runtime, applied }] of compiled) {
            const classes = applied.classes()
            files.set(path, {
                edits,
                owned,
                styles: inventory.of(path, this.#input.modules.get(path)!),
                evidence: this.#evidence.rows(path),
                classes,
                assignments: this.#keyed(classes),
                runtime,
                diagnostics: [
                    ...this.#input.modules.get(path)!.diagnostics,
                    ...this.#moduleDiagnostics(path).list,
                ],
            })
        }
        return {
            entry: this.#input.entry,
            candidates: [...candidates],
            files,
            diagnostics: [
                ...[...files.values()].flatMap((file) => file.diagnostics),
                ...this.#themeChecks.packageContracts(
                    this.#input.packageTokens?.contracts ?? [],
                    this.#input.entry
                ),
            ],
        }
    }

    styleBundles(
        module: string,
        call: TxCall & { method: 'style' }
    ): readonly MergeAssignment[] {
        return this.#builder.build(
            module,
            call.style,
            call.declaration ?? 'tx.style',
            null,
            { declaration: call.declaration ?? null, style: null }
        )
    }

    memberBundles(
        module: string,
        call: TxCall & { method: 'create' },
        member: string
    ): readonly MergeAssignment[] {
        const style = call.members.find((entry) => entry.name === member)
        if (!style) return []
        return this.#builder.build(
            module,
            style.style,
            `${call.declaration ?? 'tx.create'}.${member}`,
            null,
            { declaration: call.declaration ?? null, style: member }
        )
    }

    contractStyleBundles(
        module: string,
        call: TxCall & { method: 'contractStyle' },
        contract: TxCall & { method: 'defineStyleContract' }
    ): readonly MergeAssignment[] {
        const keys = (contract.keys ?? [])
            .map((key) => key.value)
            .filter((key) => key !== 'utilities' && isKeyName(key))
        return this.#builder.build(
            module,
            call.style,
            call.declaration ?? 'contract.style',
            {
                name:
                    contract.name?.value ?? contract.declaration ?? 'contract',
                admission: new KeyAdmission(keys),
            },
            { declaration: call.declaration ?? null, style: null }
        )
    }

    /** A contract's keys are keys (TX1209); `utilities` is none (keys-and-merging §6). */
    #checkContract(
        call: TxCall & { method: 'defineStyleContract' },
        diagnostics: ModuleDiagnostics
    ): void {
        for (const key of call.keys ?? [])
            if (key.value === 'utilities' || !isKeyName(key.value)) {
                const group = directionGroupOf(key.value)
                diagnostics.add(
                    'TX1209',
                    group === null
                        ? `"${key.value}" is not a key a contract can allow: list CSS properties in CSS-in-JS spelling.`
                        : `"${key.value}" is not a key a contract can allow: allow ${group}, which holds its direction.`,
                    key.range,
                    { key: key.value }
                )
            }
    }

    /** Each class whose fact has a key, as `[key, class]` under that key, UTF-8 order. */
    #keyed(classes: readonly string[]): [key: string, candidate: string][] {
        const keyed: [string, string][] = []
        for (const candidate of classes) {
            const answer = this.#input.facts.fact(candidate)
            if (answer?.ok === true && answer.used.fact.key.kind === 'key')
                keyed.push([answer.used.fact.key.key, candidate])
        }
        return keyed.sort(
            (left, right) =>
                compareUtf8(left[0], right[0]) || compareUtf8(left[1], right[1])
        )
    }

    #bundlesOf(path: string, call: TxCall): (readonly MergeAssignment[])[] {
        const value = this.#linker.resolve(path, {
            kind: 'call',
            call: call.id,
            range: call.range,
        })
        if (value.kind === 'handle') return [value.bundles]
        if (value.kind === 'container')
            return [...value.members.values()].flatMap((member) =>
                member.kind === 'handle' ? [member.bundles] : []
            )
        return []
    }

    /**
     * The residual of a declaration: a handle, a sheet's handles, or a variable whose `.set(value)` gives the binding
     * the runtime's `props` reads (a binding made outside `tx.props` and passed in at run time).
     */
    #literalOf(value: LinkedValue, applied: AppliedClasses): string {
        if (value.kind === 'handle') {
            applied.note(value.bundles)
            return handleLiteral(value.bundles)
        }
        if (value.kind === 'container')
            return `{${[...value.members]
                .map(([name, member]) => {
                    if (member.kind !== 'handle')
                        return `${JSON.stringify(name)}:undefined`
                    applied.note(member.bundles)
                    return `${JSON.stringify(name)}:${handleLiteral(member.bundles)}`
                })
                .join(',')}}`
        if (value.kind === 'variable') {
            const name = cssVariableName(this.#input.namespace, value.call)
            return name === null
                ? 'undefined'
                : `{"set":(value)=>({"__txVariable":1,"name":${JSON.stringify(name)},"value":value})}`
        }
        return 'undefined'
    }

    #moduleDiagnostics(path: string): ModuleDiagnostics {
        let diagnostics = this.#diagnostics.get(path)
        if (!diagnostics) {
            const analysis = this.#input.modules.get(path)!
            diagnostics = new ModuleDiagnostics(
                path,
                analysis.projection,
                this.#input.entry
            )
            this.#diagnostics.set(path, diagnostics)
        }
        return diagnostics
    }
}

/** `owned` with `more`, sorted and united; `owned` itself when `more` adds nothing. */
function ownedRanges(
    owned: readonly Range[],
    more: readonly Range[]
): readonly Range[] {
    if (more.length === 0) return owned
    const united: [number, number][] = []
    for (const [start, end] of [...owned, ...more].toSorted(
        (left, right) => left[0] - right[0] || left[1] - right[1]
    )) {
        const last = united.at(-1)
        if (last !== undefined && start <= last[1])
            last[1] = Math.max(last[1], end)
        else united.push([start, end])
    }
    return united
}

/** The owned ranges inside no call: the theme helpers a module-scope values object holds. */
function strayOwned(analysis: ModuleAnalysis): Range[] {
    const calls = analysis.calls
        .map((call) => call.range)
        .toSorted((a, b) => a[0] - b[0])
    let next = 0
    let end = -1
    return analysis.owned.filter((range) => {
        while (next < calls.length) {
            const call = calls[next]
            if (!call || call[0] > range[0]) break
            end = Math.max(end, call[1])
            next += 1
        }
        return end < range[1]
    })
}
