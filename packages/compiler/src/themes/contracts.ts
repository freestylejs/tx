import type {
    Range,
    TokenGroup,
    TokenLeaf,
    TreeEntry,
    TxCall,
} from '@tailwind-x/frontend'
import {
    compareUtf8,
    type ThemeExposure,
    type ThemeSurface,
    type TxDiagnosticFields,
    type TxErrorCode,
} from '@tailwind-x/model'
import {
    DEFAULT_SEGMENT,
    groupNamespace,
    leafName,
    themeVariable,
} from './names.ts'
import { type ValueKind, valueKindOf } from './value_kinds.ts'

/** A `tx.defineTokens()` call. */
export type TokensCall = TxCall & { readonly method: 'defineTokens' }

/** One leaf of a Token Contract, with everything its projection and its references need. */
export interface ContractLeaf {
    /** The group as written (`color`) and the source path below it (`['palette', 'brand', '500']`). */
    readonly group: string
    readonly path: readonly string[]
    /** `--color` and `palette-brand-500`. */
    readonly namespace: string
    readonly name: string
    readonly exposure: ThemeExposure
    readonly kind: ValueKind
    readonly range: Range
}

/** A problem found while reading a contract, at its range in the contract's module. */
export interface ContractProblem {
    readonly code: TxErrorCode
    readonly message: string
    readonly range: Range
    readonly fields: TxDiagnosticFields
}

/**
 * A Token Contract read from its `tx.defineTokens()` IR against a state's `ThemeSurface` (tokens-and-themes guide
 * "Token Contracts define shape, not values"): its leaves by namespace then name, each group's namespace, and the
 * problems of the shape (TX1251, TX1252, TX1256, TX1264). A namespace the surface does not list is projected as
 * `runtime` before the load; the composed state decides it afterwards (TX1251, TX1265 at compile).
 */
export class TokenContract {
    readonly id: string
    readonly module: string
    readonly call: TokensCall
    readonly leaves: readonly ContractLeaf[]
    /** Each group as written and the range of its name. */
    readonly groups: ReadonlyMap<string, Range>
    readonly problems: readonly ContractProblem[]
    readonly #bySource = new Map<string, ContractLeaf>()
    readonly #branches = new Map<string, readonly string[]>()

    constructor(
        id: string,
        module: string,
        call: TokensCall,
        surface: ThemeSurface
    ) {
        this.id = id
        this.module = module
        this.call = call
        const reader = new ShapeReader(surface)
        const groups = new Map<string, Range>()
        for (const entry of call.groups?.entries ?? [])
            reader.group(entry, groups)
        if (call.groups !== null && reader.leaves.length === 0)
            reader.problem(
                'TX1252',
                'A Token Contract has at least one tx.token() leaf.',
                call.groups.range,
                {}
            )
        this.groups = groups
        this.leaves = [...reader.leaves].sort(
            (left, right) =>
                compareUtf8(left.namespace, right.namespace) ||
                compareUtf8(left.name, right.name)
        )
        this.problems = reader.problems
        for (const leaf of this.leaves) {
            this.#bySource.set(sourceKey(leaf.group, leaf.path), leaf)
            for (let length = 0; length < leaf.path.length; length += 1) {
                const branch = sourceKey(leaf.group, leaf.path.slice(0, length))
                const children = this.#branches.get(branch) ?? []
                const child = leaf.path[length]!
                if (!children.includes(child))
                    this.#branches.set(branch, [...children, child])
            }
        }
    }

    /** The leaf at a source path (`['color', 'brand']`), the group first. */
    leaf(path: readonly string[]): ContractLeaf | undefined {
        const [group, ...rest] = path
        return group === undefined
            ? undefined
            : this.#bySource.get(sourceKey(group, rest))
    }

    /** The names below a source path when it is a group of the contract (the groups at `[]`), else `undefined`. */
    children(path: readonly string[]): readonly string[] | undefined {
        if (path.length === 0) return [...this.groups.keys()]
        const [group, ...rest] = path
        return this.#branches.get(sourceKey(group!, rest))
    }
}

const sourceKey = (group: string, path: readonly string[]): string =>
    [group, ...path].join('\u0000')

/** Walks a contract's IR, collecting leaves and the shape's problems. */
class ShapeReader {
    readonly leaves: ContractLeaf[] = []
    readonly problems: ContractProblem[] = []
    readonly #surface: ThemeSurface
    readonly #defaults: ReadonlySet<string>
    /** `--namespace` + name → the first source path that made it. */
    readonly #names = new Map<string, readonly string[]>()

    constructor(surface: ThemeSurface) {
        this.#surface = surface
        this.#defaults = new Set(surface.defaults)
    }

    problem(
        code: TxErrorCode,
        message: string,
        range: Range,
        fields: TxDiagnosticFields
    ): void {
        this.problems.push({ code, message, range, fields })
    }

    group(
        entry: TreeEntry<TokenGroup | TokenLeaf>,
        groups: Map<string, Range>
    ): void {
        const group = entry.name.value
        const namespace = groupNamespace(group)
        if (entry.value.kind === 'token') {
            this.problem(
                'TX1251',
                `Namespace group ${group} holds a token tree, not a tx.token() leaf: write ${group}: { name: tx.token() }.`,
                entry.range,
                { namespace }
            )
            return
        }
        groups.set(group, entry.name.range)
        const known = this.#surface.namespaces.find(
            (item) => item.namespace === namespace
        )
        const exposure = known?.exposure ?? 'runtime'
        const kind = valueKindOf(exposure, known?.keys ?? [])
        this.#branch(entry.value, group, [], { namespace, exposure, kind })
    }

    #branch(
        node: TokenGroup,
        group: string,
        path: readonly string[],
        context: {
            readonly namespace: string
            readonly exposure: ThemeExposure
            readonly kind: ValueKind
        }
    ): void {
        if (node.entries.length === 0) {
            this.problem(
                'TX1252',
                `Token group ${[group, ...path].join('.')} is empty: declare its tokens with tx.token().`,
                node.range,
                { namespace: context.namespace, tokenPath: path }
            )
            return
        }
        for (const entry of node.entries) {
            const segment = entry.name.value
            const next = [...path, segment]
            const fields = { namespace: context.namespace, tokenPath: next }
            if (segment === DEFAULT_SEGMENT && path.length === 0) {
                this.problem(
                    'TX1256',
                    `DEFAULT cannot be the first segment under ${group}: use it inside a nested group (${group}.brand.DEFAULT).`,
                    entry.name.range,
                    fields
                )
                continue
            }
            if (entry.value.kind === 'group') {
                this.#branch(entry.value, group, next, context)
                continue
            }
            const named = leafName(next)
            if (!named.ok) {
                this.problem(
                    'TX1256',
                    `Token path segment ${JSON.stringify(named.segment)} cannot be normalized safely.`,
                    entry.name.range,
                    fields
                )
                continue
            }
            const variable = themeVariable(context.namespace, named.name)
            const first = this.#names.get(variable)
            if (first !== undefined) {
                this.problem(
                    'TX1256',
                    `${[group, ...next].join('.')} and ${[group, ...first].join('.')} both normalize to ${variable}.`,
                    entry.name.range,
                    {
                        ...fields,
                        details: { firstPath: first, secondPath: next },
                    }
                )
                continue
            }
            this.#names.set(variable, next)
            if (this.#defaults.has(variable) && !entry.value.override)
                this.problem(
                    'TX1264',
                    `${[group, ...next].join('.')} replaces Tailwind's default ${variable}: declare it tx.token({ override: "tailwind-default" }) to replace it on purpose.`,
                    entry.name.range,
                    {
                        ...fields,
                        suggestedResolution:
                            'Use tx.token({ override: "tailwind-default" }) for an intentional replacement, or choose a project-specific name.',
                    }
                )
            this.leaves.push({
                group,
                path: next,
                namespace: context.namespace,
                name: named.name,
                exposure: context.exposure,
                kind: context.kind,
                range: entry.range,
            })
        }
    }
}
