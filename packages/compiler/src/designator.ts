import type { ModuleAnalysis, TxCall, ValueNode } from '@tailwind-x/frontend'
import { nearestName, type TxErrorCode } from '@tailwind-x/model'
import type { PackageContracts } from './package_contracts.ts'
import { type PackageTokens, reboundModule } from './package_tokens.ts'
import { RecipeAxes } from './recipe_axes.ts'
import type { ForeignReferences } from './entry_ownership.ts'
import { ExportResolver } from './export_resolver.ts'
import { tokenTreeAt } from './themes/token_tree.ts'
import { type UnknownMember, unknownMember } from './unknown_member.ts'

/** Each module's import specifiers, resolved to project files (`null`: not a project file). */
export type ModuleLinks = ReadonlyMap<
    string,
    ReadonlyMap<string, string | null>
>

/**
 * What a static reference names across the entry's modules (architecture §5), before anything is built: the declaration a
 * name, an import or a member read leads to. Building a handle needs class facts; designating needs none, so the
 * session's fact prefetch and the compile follow references the same way.
 */
/**
 * `import * as ns` of a specifier that is no module of this entry, with a package-contracts port: a member read of it
 * may be a package's Style Contract.
 */
export interface PackageImport {
    readonly module: string
    readonly specifier: string
    /** The complete member path when a project reference crosses an entry boundary. */
    readonly members?: readonly string[]
}

export type Designation =
    | {
          readonly kind: 'style'
          readonly module: string
          readonly call: TxCall & { method: 'style' }
      }
    /** A whole `tx.create()` result. */
    | {
          readonly kind: 'sheet'
          readonly module: string
          readonly call: TxCall & { method: 'create' }
      }
    /** One named style of a `tx.create()` result. */
    | {
          readonly kind: 'member'
          readonly module: string
          readonly call: TxCall & { method: 'create' }
          readonly member: string
      }
    /** A `tx.condition()`: its variant segment, `null` when the declaration has none (reported there). */
    | {
          readonly kind: 'condition'
          readonly module: string
          readonly segment: string | null
      }
    /** A `tx.css.variable()`: bound with `.set(value)` in `tx.props`. */
    | {
          readonly kind: 'variable'
          readonly module: string
          readonly call: TxCall & { method: 'variable' }
      }
    /** `variable.ref`: the variable read by a style, under a key. */
    | {
          readonly kind: 'variableRef'
          readonly module: string
          readonly call: TxCall & { method: 'variable' }
      }
    /** A `tx.defineStyleContract()`: values are built with `contract.style({...})`, never passed itself. */
    | {
          readonly kind: 'contract'
          readonly module: string
          readonly call: TxCall & { method: 'defineStyleContract' }
      }
    /** `const value = contract.style({...})` whose receiver is a Style Contract: a style certified against its keys. */
    | {
          readonly kind: 'contractStyle'
          readonly module: string
          readonly call: TxCall & { method: 'contractStyle' }
          readonly contract: Designation & { readonly kind: 'contract' }
      }
    /** A module-scope `tx.compose(...)`: a handle when its arguments are static, a runtime value otherwise. */
    | {
          readonly kind: 'compose'
          readonly module: string
          readonly call: TxCall & { method: 'compose' }
      }
    /** A `tx.recipe()` / `tx.slotRecipe()`: called with a selection, never a style itself. */
    | {
          readonly kind: 'recipe'
          readonly module: string
          readonly call: TxCall & { method: 'recipe' | 'slotRecipe' }
      }
    /** `recipe(selection, ...styles)` written in `module`: folded when the recipe and the styles are static. */
    | {
          readonly kind: 'invocation'
          readonly module: string
          readonly recipe: Designation & { readonly kind: 'recipe' }
          readonly node: ValueNode & { readonly kind: 'invoke' }
      }
    /** A slot invocation always produces the declared member shape, even for a runtime selection. */
    | { readonly kind: 'slotContainer'; readonly slots: readonly string[] }
    /** One slot is a style handle whose bundles are selected at runtime. */
    | { readonly kind: 'slotMember'; readonly name: string }
    /** A `tx.defineTokens()` Token Contract: its tokens are read as members (`tokens.color.brand`). */
    | {
          readonly kind: 'tokens'
          readonly module: string
          readonly call: TxCall & { method: 'defineTokens' }
      }
    /** A group of a Token Contract (`tokens.color`): its source path, the namespace group first. */
    | {
          readonly kind: 'tokenGroup'
          readonly module: string
          readonly call: TxCall & { method: 'defineTokens' }
          readonly path: readonly string[]
      }
    /** A token of a Token Contract (`tokens.color.brand`): a key materializes its class (keys-and-merging §5). */
    | {
          readonly kind: 'token'
          readonly module: string
          readonly call: TxCall & { method: 'defineTokens' }
          readonly path: readonly string[]
      }
    /** A `tx.createTheme()` Theme Family: applied at run time with `.attrs(mode)`. */
    | {
          readonly kind: 'theme'
          readonly module: string
          readonly call: TxCall & { method: 'createTheme' }
      }
    /** A `tx.createThemeOverride()`: applied at run time with `.attrs()`. */
    | {
          readonly kind: 'override'
          readonly module: string
          readonly call: TxCall & { method: 'createThemeOverride' }
      }
    | { readonly kind: 'namespace'; readonly module: string }
    /** A value of a project module outside this entry's modules: it belongs to another entry (TX1701 for a variable). */
    | {
          readonly kind: 'foreign'
          readonly module: string
          readonly via?: PackageImport
      }
    | { readonly kind: 'empty' }
    /** A runtime value: an unknown import, a parameter, anything the frontend kept as source text. */
    | { readonly kind: 'runtime'; readonly via?: PackageImport }
    /** Not a static TX value: the diagnostic's code and reason. */
    | {
          readonly kind: 'invalid'
          readonly code: TxErrorCode
          readonly reason: string
          /** The member read that names nothing, when that is why. */
          readonly unknown?: UnknownMember
      }

/** A name a package record gives, as a class literal of no source range. */
const recordLiteral = (value: string) => ({ value, range: [0, 0] as const })

export class Designator {
    readonly #modules: ReadonlyMap<string, ModuleAnalysis>
    readonly #links: ModuleLinks
    readonly #packages: PackageContracts | undefined
    readonly #tokens: PackageTokens | undefined
    readonly #foreign: ForeignReferences | undefined
    readonly #exports: ExportResolver
    readonly #memo = new Map<string, Designation>()
    readonly #resolving = new Set<string>()

    constructor(
        modules: ReadonlyMap<string, ModuleAnalysis>,
        links: ModuleLinks,
        packages?: PackageContracts,
        tokens?: PackageTokens,
        foreign?: ForeignReferences
    ) {
        this.#modules = modules
        this.#links = links
        this.#exports = new ExportResolver(modules, links)
        this.#packages = packages
        this.#tokens = tokens
        this.#foreign = foreign
    }

    /** What a node of `module` names. */
    designate(module: string, node: ValueNode): Designation {
        switch (node.kind) {
            case 'call':
                return this.#call(module, node.call)
            case 'local':
                return this.#local(module, node.name)
            case 'import':
                return this.#import(module, node.import, node.name)
            case 'member':
                return this.#read(module, node)
            case 'empty':
                return { kind: 'empty' }
            case 'invoke': {
                const recipe = this.designate(module, node.callee)
                if (recipe.kind !== 'recipe') return { kind: 'runtime' }
                // A static selection selects declared axes and choices, as defaults do (the types agree, I8).
                const config = recipe.call.recipe
                if (config !== null) {
                    const axes = new RecipeAxes(config)
                    for (const selection of node.selection ?? []) {
                        const problem = axes.problem(selection, 'The call')
                        if (problem !== null)
                            return {
                                kind: 'invalid',
                                code: 'TX1006',
                                reason: `the recipe call selects nothing declared: ${problem.message.replace(/\.$/u, '')}`,
                            }
                    }
                }
                if (recipe.call.method === 'slotRecipe')
                    return {
                        kind: 'slotContainer',
                        slots: config?.slots?.map((slot) => slot.value) ?? [],
                    }
                if (node.selection === null) return { kind: 'runtime' }
                return { kind: 'invocation', module, recipe, node }
            }
            case 'localShape': {
                const value = this.designate(module, node.value)
                return value.kind === 'slotContainer' ||
                    value.kind === 'slotMember'
                    ? value
                    : { kind: 'runtime' }
            }
            // A binding bound to a name is passed on at run time: the runtime's props reads it.
            case 'set':
            case 'dynamic':
            case 'list':
                // A list bound to a name stays a runtime value: the residual keeps it, built of handle literals.
                return { kind: 'runtime' }
            case 'when':
            case 'either':
            case 'fallback':
                return {
                    kind: 'invalid',
                    code: 'TX1006',
                    reason: 'a runtime choice is allowed only as an argument of tx.props, tx.className or tx.compose',
                }
        }
    }

    /** A member read; one a `tx.create()` result does not have carries where it is read and the nearest member. */
    #read(
        module: string,
        node: ValueNode & { readonly kind: 'member' }
    ): Designation {
        const object = this.designate(module, node.object)
        const value = this.#member(object, node.name)
        if (object.kind !== 'sheet' || value.kind !== 'invalid') return value
        return {
            ...value,
            unknown: unknownMember(
                module,
                this.#modules.get(module)?.imports ?? [],
                node,
                object.call.members.map((member) => member.name)
            ),
        }
    }

    /** What a module exports under `name`. */
    exported(
        module: string,
        name: string,
        members: readonly string[] = []
    ): Designation {
        const resolved = this.#exports.resolve(module, name)
        let value: Designation
        switch (resolved.kind) {
            case 'missing':
            case 'ambiguous':
                return {
                    kind: 'invalid',
                    code: 'TX1006',
                    reason:
                        resolved.kind === 'missing'
                            ? `${module} does not export "${name}"`
                            : `${module} has ambiguous star exports for "${name}"`,
                }
            case 'local':
                value = this.#local(resolved.module, resolved.name)
                break
            case 'external':
                value = this.#import(
                    resolved.module,
                    resolved.index,
                    resolved.name
                )
                break
            case 'namespace':
                value = resolved
                break
            case 'runtime':
                value = resolved
                break
        }
        return members.reduce(
            (object, member) => this.#member(object, member),
            value
        )
    }

    #call(module: string, id: number): Designation {
        const call = this.#modules.get(module)?.calls[id]
        if (!call)
            return { kind: 'invalid', code: 'TX1006', reason: 'unknown call' }
        switch (call.method) {
            case 'style':
                return { kind: 'style', module, call }
            case 'create':
                return { kind: 'sheet', module, call }
            case 'condition':
                return {
                    kind: 'condition',
                    module,
                    segment: call.segment?.value ?? null,
                }
            case 'variable':
                return { kind: 'variable', module, call }
            case 'compose':
                return {
                    kind: 'compose',
                    module,
                    call: call as TxCall & { method: 'compose' },
                }
            case 'recipe':
            case 'slotRecipe':
                return { kind: 'recipe', module, call }
            case 'defineStyleContract':
                return { kind: 'contract', module, call }
            case 'defineTokens':
                return { kind: 'tokens', module, call }
            case 'createTheme':
                return { kind: 'theme', module, call }
            case 'createThemeOverride':
                return { kind: 'override', module, call }
            case 'packageTokens':
                return this.#packageTokens(call)
            case 'contractStyle': {
                // A receiver that is no Style Contract makes the call someone else's: a runtime value.
                const contract = this.designate(module, call.contract)
                return contract.kind === 'contract'
                    ? { kind: 'contractStyle', module, call, contract }
                    : { kind: 'runtime' }
            }
            default:
                return {
                    kind: 'invalid',
                    code: 'TX1006',
                    reason: `tx.${call.method}() gives a value TX does not track; pass its arguments instead`,
                }
        }
    }

    #local(module: string, name: string): Designation {
        const binding = this.#modules
            .get(module)
            ?.bindings.find((entry) => entry.name === name)
        if (!binding) return { kind: 'runtime' }
        return this.#guarded(`${module}\u0000local\u0000${name}`, () =>
            this.designate(module, binding.value)
        )
    }

    #import(module: string, index: number, name: string): Designation {
        const record = this.#modules.get(module)?.imports[index]
        if (!record)
            return { kind: 'invalid', code: 'TX1006', reason: 'unknown import' }
        const target = this.#links.get(module)?.get(record.specifier) ?? null
        if (target === null || !this.#modules.has(target)) {
            const via = {
                module,
                specifier: record.specifier,
                members: name === '*' ? [] : [name],
            }
            const outside: Designation =
                target === null
                    ? { kind: 'runtime', via }
                    : { kind: 'foreign', module: target, via }
            if (name === '*') return outside
            return (
                this.#packaged(module, record.specifier, name) ??
                this.#foreign?.resolve(module, record.specifier, [name]) ??
                outside
            )
        }
        if (name === '*') return { kind: 'namespace', module: target }
        return this.#guarded(
            `${module}\u0000import\u0000${index}\u0000${name}`,
            () => this.exported(target, name)
        )
    }

    #member(object: Designation, name: string): Designation {
        switch (object.kind) {
            case 'slotContainer':
                return object.slots.includes(name)
                    ? { kind: 'slotMember', name }
                    : {
                          kind: 'invalid',
                          code: 'TX1006',
                          reason: `the slot recipe has no member "${name}"`,
                      }
            case 'sheet':
                return object.call.members.some((entry) => entry.name === name)
                    ? {
                          kind: 'member',
                          module: object.module,
                          call: object.call,
                          member: name,
                      }
                    : {
                          kind: 'invalid',
                          code: 'TX1006',
                          reason: `the styles have no member "${name}"`,
                      }
            case 'namespace':
                return this.exported(object.module, name)
            case 'tokens':
                return this.#token(object.module, object.call, [name])
            case 'tokenGroup':
                return this.#token(object.module, object.call, [
                    ...object.path,
                    name,
                ])
            case 'variable':
                return name === 'ref'
                    ? {
                          kind: 'variableRef',
                          module: object.module,
                          call: object.call,
                      }
                    : {
                          kind: 'invalid',
                          code: 'TX1006',
                          reason: `a tx.css.variable() is read as .ref in a style and bound with .set(value) in tx.props(), not .${name}`,
                      }
            case 'runtime':
            case 'foreign': {
                const via = object.via
                const members = [...(via?.members ?? []), name]
                return (
                    (via && members.length === 1
                        ? this.#packaged(via.module, via.specifier, name)
                        : undefined) ??
                    (via &&
                        this.#foreign?.resolve(
                            via.module,
                            via.specifier,
                            members
                        )) ??
                    (via ? { ...object, via: { ...via, members } } : object)
                )
            }
            default:
                return {
                    kind: 'invalid',
                    code: 'TX1006',
                    reason: `"${name}" is not a member of a TX value`,
                }
        }
    }

    /**
     * A package's Style Contract, as a `tx.defineStyleContract(name, { keys })` call of its own: a value built
     * with `contract.style({...})` is then admitted by its keys exactly as for a local contract.
     */
    #packaged(
        module: string,
        specifier: string,
        name: string
    ): Designation | undefined {
        const found = this.#packages?.contract(module, specifier, name)
        if (found === undefined) return undefined
        return {
            kind: 'contract',
            module: `package:${found.module}`,
            call: {
                id: -1,
                range: [0, 0],
                declaration: found.exportName,
                method: 'defineStyleContract',
                name: recordLiteral(found.name),
                keys: found.keys.map(recordLiteral),
            },
        }
    }

    /** `tx.packageTokens(pkg, name)`: the rebound contract it names, as a Token Contract of its own pseudo-module. */
    #packageTokens(call: TxCall & { method: 'packageTokens' }): Designation {
        // Arguments the frontend could not read were reported there.
        if (call.package === null || call.name === null)
            return {
                kind: 'invalid',
                code: 'TX1001',
                reason: 'tx.packageTokens() takes two string literals',
            }
        const written = `tx.packageTokens(${JSON.stringify(call.package.value)}, ${JSON.stringify(call.name.value)})`
        const found = this.#tokens?.contract(
            call.package.value,
            call.name.value
        ) ?? {
            kind: 'missing',
            reason: `${call.package.value} is not a linked package of this entry`,
        }
        if (found.kind === 'missing')
            return {
                kind: 'invalid',
                code: 'TX1602',
                reason: `${written} names no Token Contract: ${found.reason}`,
            }
        return {
            kind: 'tokens',
            module: reboundModule(found.contract.id),
            call: found.contract.call,
        }
    }

    /** A member read of a Token Contract: a group, a token, or TX1004 with the nearest name. */
    #token(
        module: string,
        call: TxCall & { method: 'defineTokens' },
        path: readonly string[]
    ): Designation {
        const found = tokenTreeAt(call.groups, path)
        if (found.kind === 'leaf') return { kind: 'token', module, call, path }
        if (found.kind === 'group')
            return { kind: 'tokenGroup', module, call, path }
        const nearest = nearestName(path.at(-1)!, found.names)
        return {
            kind: 'invalid',
            code: 'TX1004',
            reason: `${path.join('.')} is not a token of ${call.declaration ?? 'the Token Contract'}${nearest === undefined ? '' : ` (did you mean ${[...path.slice(0, -1), nearest].join('.')}?)`}`,
        }
    }

    /** Designates once; a reference met again while it resolves is a cycle (TX1005). */
    #guarded(key: string, designate: () => Designation): Designation {
        const cached = this.#memo.get(key)
        if (cached) return cached
        if (this.#resolving.has(key))
            return {
                kind: 'invalid',
                code: 'TX1005',
                reason: 'a cyclic static dependency',
            }
        this.#resolving.add(key)
        try {
            const value = designate()
            this.#memo.set(key, value)
            return value
        } finally {
            this.#resolving.delete(key)
        }
    }
}
