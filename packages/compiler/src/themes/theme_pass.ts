import type {
    ClassLiteral,
    ModuleAnalysis,
    Range,
    ThemeScalar,
    TxCall,
    ValueNode,
} from '@tailwind-x/frontend'
import {
    compareUtf8,
    EMPTY_THEME_PROJECTION,
    type ThemeMode,
    type ThemeProjection,
    type ThemeSurface,
    type TxDiagnostic,
    type TxDiagnosticFields,
    type TxErrorCode,
} from '@tailwind-x/model'
import { Designator, type ModuleLinks } from '../designator.ts'
import type { ForeignReferences } from '../entry_ownership.ts'
import { ModuleDiagnostics } from '../diagnostics.ts'
import { reboundModule } from '../package_tokens.ts'
import { type ContractLeaf, TokenContract } from './contracts.ts'
import { resolveValues } from './families.ts'
import {
    describe,
    type Family,
    type OverrideProjection,
    projectFamilies,
} from './family_projection.ts'
import { declarationId, overrideId, themeVariable } from './names.ts'
import { NativeDefaults } from './native_defaults.ts'
import type { PackageThemes } from './package_themes.ts'
import type { ReferenceTarget, ScalarContext } from './scalars.ts'
import { RootLocator, type ThemeLocator } from './root_locator.ts'
import { ThemeRoots } from './theme_roots.ts'
import { type ThemeFamilyView, themeInventory } from './theme_inventory.ts'

export interface ThemePassInput {
    /** The entry id the diagnostics name. */
    readonly entry: string
    readonly modules: ReadonlyMap<string, ModuleAnalysis>
    readonly links: ModuleLinks
    /** The Level 1 surface of the state the projection is made for. */
    readonly surface: ThemeSurface
    /** The backing variables' scope. */
    readonly scope: string
    /** The project root: declaration ids are relative to it. */
    readonly root: string
    /** The linked packages' rebound Token Contracts and Theme Families; none when absent. */
    readonly packages?: PackageThemes
    readonly foreign?: ForeignReferences
    /** The entry's `theme` locator: it names the root Theme Family; absent, the families' `root` options elect it. */
    readonly locator?: ThemeLocator
}

type ThemeCall = TxCall & { readonly method: 'createTheme' }
type OverrideCall = TxCall & { readonly method: 'createThemeOverride' }

const MODES: readonly ThemeMode[] = ['light', 'dark', 'system']

/**
 * The compiler's theme pass: an entry's Token Contracts, Theme Families and Overrides, read from the IR
 * before the state that holds them is loaded, become its `ThemeProjection`. It checks the shapes, the values and the
 * one root (TX1251–TX1262, TX1264, TX1266, TX1267); what only the composed state can tell (TX1251 for a namespace no
 * root reads, TX1263, TX1265) is the entry compiler's. Linked packages' definitions are rebound beside the local
 * ones and checked by the same rules; their problems are unlocated diagnostics naming the package.
 */
export class ThemePass {
    readonly #input: ThemePassInput
    readonly #designator: Designator
    readonly #diagnostics = new Map<string, ModuleDiagnostics>()
    readonly #unlocated: TxDiagnostic[] = []
    readonly #contracts = new Map<string, TokenContract>()
    readonly #natives: NativeDefaults

    constructor(input: ThemePassInput) {
        this.#input = input
        this.#natives = new NativeDefaults(input.surface, input.scope)
        this.#designator = new Designator(
            input.modules,
            input.links,
            undefined,
            input.packages,
            input.foreign
        )
    }

    project(): {
        projection: ThemeProjection
        diagnostics: TxDiagnostic[]
        /** Every family with its values (`tx inspect-theme`), local first. */
        themes: ThemeFamilyView[]
    } {
        const paths = [...this.#input.modules.keys()].sort(compareUtf8)
        const calls = (method: TxCall['method']) =>
            paths.flatMap((module) =>
                this.#input.modules
                    .get(module)!
                    .calls.filter((call) => call.method === method)
                    .map((call) => ({ module, call }))
            )
        for (const { module, call } of calls('defineTokens'))
            this.#contract(
                declarationId(
                    this.#input.root,
                    module,
                    call.declaration,
                    call.id
                ),
                module,
                call as TxCall & { method: 'defineTokens' }
            )
        for (const rebound of this.#input.packages?.contracts ?? [])
            this.#contract(rebound.id, reboundModule(rebound.id), rebound.call)
        this.#reportSharedNames()
        const local = this.#located(
            calls('createTheme').flatMap(({ module, call }) =>
                this.#family(module, call as ThemeCall)
            )
        )
        const families = [...local, ...this.#packageFamilies(local)]
        const root = new ThemeRoots(
            (...report) => this.#report(...report),
            (module) => this.#input.modules.has(module)
        ).elect(local, families.slice(local.length), [
            ...this.#contracts.values(),
        ])
        const overrides = calls('createThemeOverride').flatMap(
            ({ module, call }) =>
                this.#override(module, call as OverrideCall, families)
        )
        const projection =
            this.#contracts.size === 0 || families.length === 0
                ? EMPTY_THEME_PROJECTION
                : projectFamilies(
                      this.#input.scope,
                      families,
                      overrides,
                      root?.mode ?? 'system',
                      this.#input.surface.defaults
                  )
        return {
            projection,
            themes: themeInventory(this.#input.root, families, root),
            diagnostics: [
                ...paths.flatMap(
                    (module) => this.#diagnostics.get(module)?.list ?? []
                ),
                ...this.#unlocated,
            ],
        }
    }

    /** The local families as the entry's `theme` locator elects among them; as created without one, or once it is reported. */
    #located(local: readonly Family[]): readonly Family[] {
        const locator = this.#input.locator
        if (locator === undefined) return local
        const elected = new RootLocator({
            locator,
            entry: this.#input.entry,
            root: this.#input.root,
            modules: new Set(this.#input.modules.keys()),
            designator: this.#designator,
        }).elect(local)
        if ('families' in elected) return elected.families
        this.#unlocated.push(elected.problem)
        return local
    }

    #contract(
        id: string,
        module: string,
        call: TxCall & { readonly method: 'defineTokens' }
    ): void {
        const contract = new TokenContract(
            id,
            module,
            call,
            this.#input.surface
        )
        for (const problem of contract.problems)
            this.#report(
                module,
                problem.code,
                problem.message,
                problem.range,
                problem.fields
            )
        this.#contracts.set(contractKey(module, call.id), contract)
    }

    /**
     * TX1256: two contracts of the entry name one theme variable; TX1607 when a linked package's contract is one of
     * them, reported at the local token when there is one.
     */
    #reportSharedNames(): void {
        const owners = new Map<
            string,
            { contract: TokenContract; leaf: ContractLeaf }
        >()
        for (const contract of this.#contracts.values())
            for (const leaf of contract.leaves) {
                const variable = themeVariable(leaf.namespace, leaf.name)
                const first = owners.get(variable)
                if (first === undefined) {
                    owners.set(variable, { contract, leaf })
                    continue
                }
                const fields = {
                    namespace: leaf.namespace,
                    tokenPath: leaf.path,
                }
                if (this.#isLocal(contract) && this.#isLocal(first.contract)) {
                    this.#report(
                        contract.module,
                        'TX1256',
                        `${variable} is declared by ${first.contract.id} and by ${contract.id}: a token has one Token Contract.`,
                        leaf.range,
                        fields
                    )
                    continue
                }
                const at = this.#isLocal(first.contract)
                    ? first
                    : { contract, leaf }
                this.#report(
                    at.contract.module,
                    'TX1607',
                    `${variable} is declared by ${first.contract.id} and by ${contract.id}, a linked package's Token Contract: a token has one Token Contract.`,
                    at.leaf.range,
                    {
                        ...fields,
                        suggestedResolution:
                            "Rename your own token, or re-theme the package's contract with tx.createTheme(tx.packageTokens(pkg, name), values).",
                    }
                )
            }
    }

    #family(module: string, call: ThemeCall): Family[] {
        const contract = this.#contractOf(
            module,
            call.contract,
            'tx.createTheme()'
        )
        const mode = this.#mode(module, call.defaultMode)
        if (contract === null) return []
        return [this.#resolved(module, call, contract, call.root ?? true, mode)]
    }

    /** The family of `call` on `contract`; values the frontend could not read were reported there, and project nothing. */
    #resolved(
        module: string,
        call: ThemeCall,
        contract: TokenContract,
        root: boolean,
        mode: ThemeMode
    ): Family {
        if (call.values === null)
            return {
                module,
                call,
                contract,
                root,
                mode,
                assignments: new Map(),
            }
        const resolved = resolveValues(
            this.#scalars(module),
            contract,
            call.values,
            true
        )
        for (const problem of resolved.problems)
            this.#report(
                module,
                problem.code,
                problem.message,
                problem.range,
                problem.fields
            )
        return {
            module,
            call,
            contract,
            root,
            mode,
            assignments: resolved.assignments,
        }
    }

    /**
     * The linked packages' families, each resolved against its rebound contract as a local family is; a family an
     * application family replaces (`tx.createTheme(tx.packageTokens(...), values)`) is dropped (library reference D).
     */
    #packageFamilies(local: readonly Family[]): Family[] {
        const replaced = new Set(local.map((family) => family.contract))
        return (this.#input.packages?.families ?? []).flatMap((family) => {
            const module = reboundModule(family.id)
            const contract = this.#contracts.get(
                contractKey(reboundModule(family.contract), -1)
            )
            if (contract === undefined) {
                this.#report(
                    module,
                    'TX1706',
                    `${family.id} themes ${family.contract}, a Token Contract its package does not ship: reinstall or rebuild the package.`,
                    [0, 0]
                )
                return []
            }
            if (replaced.has(contract)) return []
            return [
                this.#resolved(
                    module,
                    family.call,
                    contract,
                    family.producerRoot,
                    family.defaultMode
                ),
            ]
        })
    }

    /** The contract a family names, or `null` after TX1259 (TX1602 for a `tx.packageTokens()` that names none). */
    #contractOf(
        module: string,
        node: ValueNode,
        written: string
    ): TokenContract | null {
        const target = this.#designator.designate(module, node)
        if (target.kind === 'tokens') {
            const contract = this.#contracts.get(
                contractKey(target.module, target.call.id)
            )
            if (contract !== undefined) return contract
        }
        if (target.kind === 'invalid') {
            this.#report(module, target.code, `${target.reason}.`, node.range)
            return null
        }
        this.#report(
            module,
            'TX1259',
            target.kind === 'foreign'
                ? `${written} names a Token Contract of ${target.module}, a module outside this entry: include it in the entry.`
                : `${written} takes the Token Contract tx.defineTokens() returns, not ${describe(target.kind)}.`,
            node.range
        )
        return null
    }

    #mode(module: string, literal: ClassLiteral | null): ThemeMode {
        if (literal === null) return 'system'
        if ((MODES as readonly string[]).includes(literal.value))
            return literal.value as ThemeMode
        this.#report(
            module,
            'TX1261',
            `defaultMode is "light", "dark" or "system", not ${JSON.stringify(literal.value)}.`,
            literal.range
        )
        return 'system'
    }

    #override(
        module: string,
        call: OverrideCall,
        families: readonly Family[]
    ): OverrideProjection[] {
        const family = this.#overridden(module, call, families)
        const contract = family?.contract ?? null
        if (contract === null || call.values === null) return []
        const resolved = resolveValues(
            this.#scalars(module),
            contract,
            call.values,
            false
        )
        for (const problem of resolved.problems)
            this.#report(
                module,
                problem.code,
                problem.message,
                problem.range,
                problem.fields
            )
        const assignments = [...resolved.assignments.values()]
        for (const assignment of assignments)
            if (assignment.leaf.exposure !== 'runtime')
                this.#report(
                    module,
                    'TX1261',
                    `${[assignment.leaf.group, ...assignment.leaf.path].join('.')} is a ${assignment.leaf.exposure} token: an override sets runtime tokens only.`,
                    assignment.range,
                    {
                        namespace: assignment.leaf.namespace,
                        tokenPath: assignment.leaf.path,
                    }
                )
        if (call.values.entries.length === 0)
            this.#report(
                module,
                'TX1252',
                'A Theme Override sets at least one token.',
                call.values.range
            )
        const id = overrideId(
            declarationId(this.#input.root, module, call.declaration, call.id)
        )
        return [
            {
                id,
                assignments: assignments.filter(
                    (assignment) => assignment.leaf.exposure === 'runtime'
                ),
            },
        ]
    }

    /**
     * The family an override varies: the entry's root family (an override is a subset of the exact root contract,
     * TX1705), or, for a linked package's contract (`tx.packageTokens()`), that contract's family after replacement,
     * root or not (library reference D). `null` once reported.
     */
    #overridden(
        module: string,
        call: OverrideCall,
        families: readonly Family[]
    ): Family | null {
        const target = this.#designator.designate(module, call.family)
        if (
            target.kind === 'tokens' &&
            !this.#input.modules.has(target.module)
        ) {
            const contract = this.#contracts.get(
                contractKey(target.module, target.call.id)
            )
            return families.find((item) => item.contract === contract) ?? null
        }
        if (target.kind === 'invalid') {
            this.#report(
                module,
                target.code,
                `${target.reason}.`,
                call.family.range
            )
            return null
        }
        if (target.kind !== 'theme') {
            this.#report(
                module,
                target.kind === 'tokens' ? 'TX1252' : 'TX1259',
                `tx.createThemeOverride() takes the Theme Family tx.createTheme() returns, not ${describe(target.kind)}.`,
                call.family.range
            )
            return null
        }
        const family = families.find(
            (item) =>
                item.module === target.module && item.call.id === target.call.id
        )
        if (family !== undefined && !family.root) {
            this.#report(
                module,
                'TX1705',
                `tx.createThemeOverride() overrides the entry's root Theme Family; ${target.call.declaration ?? 'this family'} is created with { root: false }.`,
                call.family.range,
                {
                    suggestedResolution:
                        'Override the root family, or make this family the root.',
                }
            )
            return null
        }
        return family ?? null
    }

    /** How the values of `module` resolve static token references. */
    #scalars(module: string): ScalarContext {
        return {
            surface: this.#input.surface,
            scope: this.#input.scope,
            natives: this.#natives,
            reference: (scalar: ThemeScalar & { readonly kind: 'ref' }) =>
                this.#reference(module, scalar.ref),
        }
    }

    #reference(module: string, node: ValueNode): ReferenceTarget {
        const target = this.#designator.designate(module, node)
        if (target.kind === 'token') {
            const contract = this.#contracts.get(
                contractKey(target.module, target.call.id)
            )
            const leaf = contract?.leaf(target.path)
            if (contract !== undefined && leaf !== undefined)
                return { kind: 'leaf', contract, leaf }
        }
        if (target.kind === 'invalid')
            return {
                kind: 'problem',
                code: target.code,
                reason: `${target.reason}.`,
            }
        return {
            kind: 'problem',
            code: 'TX1259',
            reason: `A theme value reads a token of its contract, not ${describe(target.kind)}.`,
        }
    }

    #isLocal(contract: TokenContract): boolean {
        return this.#input.modules.has(contract.module)
    }

    /** A problem of a project module, located in it; one of a linked package's definitions, unlocated and named. */
    #report(
        module: string,
        code: TxErrorCode,
        message: string,
        range: Range,
        fields: TxDiagnosticFields = {}
    ): void {
        const analysis = this.#input.modules.get(module)
        if (analysis === undefined) {
            const id = module.replace(/^package:/u, '')
            const owner = id.slice(0, id.indexOf(':'))
            const named = message.includes(owner)
                ? message
                : `${id}: ${message}`
            if (!this.#unlocated.some((item) => item.message === named))
                this.#unlocated.push({
                    code,
                    message: named,
                    entryId: this.#input.entry,
                    ...fields,
                })
            return
        }
        let diagnostics = this.#diagnostics.get(module)
        if (diagnostics === undefined) {
            diagnostics = new ModuleDiagnostics(
                module,
                analysis.projection,
                this.#input.entry
            )
            this.#diagnostics.set(module, diagnostics)
        }
        diagnostics.add(code, message, range, fields)
    }
}

const contractKey = (module: string, call: number): string =>
    `${module}\u0000${call}`
