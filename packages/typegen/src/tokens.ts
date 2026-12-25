/**
 * Token types (tokens-and-themes guide, keys-and-merging §5, architecture §4.4): the theme namespaces a Token Contract may name
 * and what each takes, and which tokens each style key takes. Typegen does not decide the token rule: a token of
 * namespace `--N` under key `K` takes the root of `K` the compiler's `TokenReferences` materializes it on. `keyRoots`
 * and `tokenRoots` list the roots, `tokenCandidate` writes each root's class for the token, the session answers each
 * class with its fact, and model's `tokenQualifies` and `widestRoot` decide, as the compiler does (I8). A token whose
 * qualifying roots have no widest one is TX1263 at build, so its key does not offer it.
 */
import {
    admissionSignature,
    type AdmissionSignature,
    type CatalogueSummary,
    TX_DIRECTION_GROUPS,
    type ClassFact,
    compareUtf8,
    keyRoots,
    type ProjectedToken,
    type ThemeProjection,
    type ThemeSurface,
    tokenCandidate,
    tokenQualifies,
    tokenRoots,
    widestRoot,
} from '@tailwind-x/model'
import { valueKindOf } from '@tailwind-x/compiler'
import { renderNativeSurface, surfaceGroups } from './native.ts'
import { code, docBlock, literalUnion } from './text.ts'

/**
 * What typegen reads of an entry's theme: the projection the compiler's theme pass made for the entry, and the
 * theme surface of the state that holds it (Level 2's `surface`, the composed state's).
 */
export interface ThemeTypesInput {
    /** Each projected token's group, path, namespace and name. */
    readonly projection: Pick<ThemeProjection, 'tokens'>
    readonly surface: ThemeSurface
}

/** A token class's fact, or `null` when Tailwind has no such class. */
export type TokenAnswers = (candidate: string) => ClassFact | null

/** The tokens of one group a key takes, by their paths as the contract writes them (`palette.brand.500`). */
export interface TokenRefSet {
    readonly group: string
    readonly paths: readonly string[]
}

/** The actual selected class of a token or directional member, under its authoring key. */
export interface ContractToken {
    readonly key: string
    readonly group: string
    readonly path: string
    readonly direction: string | null
    readonly admission: AdmissionSignature
}

interface ResolvedTokens {
    readonly ordinary: ReadonlyMap<string, readonly TokenRefSet[]>
    readonly contracts: readonly ContractToken[]
}

/** One root's class for one token, under one key that lists the root. */
interface TokenProbe {
    readonly key: string
    readonly root: string
    readonly token: ProjectedToken
    readonly candidate: string
}

export class TokenKeyTable {
    readonly #probes: readonly TokenProbe[]

    constructor(
        summary: Pick<CatalogueSummary, 'classes' | 'namespaces' | 'prefix'>,
        tokens: readonly ProjectedToken[],
        rootsByKey?: ReturnType<typeof keyRoots>
    ) {
        const probes: TokenProbe[] = []
        if (tokens.length > 0) {
            const taking = new Map<string, ReadonlySet<string>>()
            const takingOf = (namespace: string) => {
                let roots = taking.get(namespace)
                if (roots === undefined)
                    taking.set(
                        namespace,
                        (roots = new Set(
                            tokenRoots(summary.namespaces, namespace)
                        ))
                    )
                return roots
            }
            for (const [key, roots] of rootsByKey ?? keyRoots(summary))
                for (const token of tokens) {
                    const reach = takingOf(token.namespace)
                    for (const root of roots)
                        if (reach.has(root))
                            probes.push({
                                key,
                                root,
                                token,
                                candidate: tokenCandidate(
                                    summary.prefix,
                                    root,
                                    token.name
                                ),
                            })
                }
        }
        this.#probes = probes
    }

    /** The token classes, one per root and token, in a stable order. */
    probes(): readonly string[] {
        return [...new Set(this.#probes.map((probe) => probe.candidate))]
    }

    /**
     * Each key's tokens, by group in UTF-8 order, each group's paths in UTF-8 order: the tokens whose qualifying roots
     * under the key (`tokenQualifies`) have a widest one (`widestRoot`).
     */
    answer(facts: TokenAnswers): ReadonlyMap<string, readonly TokenRefSet[]> {
        return this.resolve(facts).ordinary
    }

    resolve(facts: TokenAnswers): ResolvedTokens {
        const qualifying = new Map<
            string,
            {
                readonly key: string
                readonly token: ProjectedToken
                readonly roots: { root: string; fact: ClassFact }[]
            }
        >()
        for (const probe of this.#probes) {
            const id = `${probe.key}\u0000${probe.token.namespace}\u0000${probe.token.name}`
            let entry = qualifying.get(id)
            if (entry === undefined)
                qualifying.set(
                    id,
                    (entry = { key: probe.key, token: probe.token, roots: [] })
                )
            const fact = facts(probe.candidate)
            if (fact !== null) entry.roots.push({ root: probe.root, fact })
        }
        const byKey = new Map<string, Map<string, Set<string>>>()
        const contracts: ContractToken[] = []
        for (const { key, token, roots } of qualifying.values()) {
            for (const direction of [
                null,
                ...(TX_DIRECTION_GROUPS[key] ?? []).filter(
                    (property) => property !== key
                ),
            ]) {
                const eligible = roots.filter(({ fact }) =>
                    tokenQualifies(fact, key, direction)
                )
                const widest = widestRoot(eligible)
                const selected = eligible.find((entry) => entry.root === widest)
                if (!selected) continue
                contracts.push({
                    key,
                    group: token.group,
                    path: token.path,
                    direction,
                    admission: admissionSignature(selected.fact),
                })
                if (direction !== null) continue
                let groups = byKey.get(key)
                if (groups === undefined) byKey.set(key, (groups = new Map()))
                let paths = groups.get(token.group)
                if (paths === undefined)
                    groups.set(token.group, (paths = new Set()))
                paths.add(token.path)
            }
        }
        const ordinary = new Map(
            [...byKey]
                .sort(([left], [right]) => compareUtf8(left, right))
                .map(([key, groups]) => [
                    key,
                    [...groups]
                        .sort(([left], [right]) => compareUtf8(left, right))
                        .map(([group, paths]) => ({
                            group,
                            paths: [...paths].sort(compareUtf8),
                        })),
                ])
        )
        return { ordinary, contracts }
    }
}

/**
 * The catalogue layer's `theme.d.ts`: the groups a contract may name, what each takes, the native surface, and one
 * `TxTokenRef` alias per distinct set of tokens a key takes. `refs` gives each key's token aliases (`tokenRefs`).
 */
export class ThemeRenderer {
    readonly #surface: ThemeSurface
    readonly #documentation: boolean
    readonly #aliases = new Map<string, string>()
    readonly #lines: string[] = []

    constructor(surface: ThemeSurface, documentation: boolean) {
        this.#surface = surface
        this.#documentation = documentation
    }

    /** The alias names of a key's token sets, rendered once per distinct set, for `properties.d.ts` to reference. */
    tokenRefs(sets: readonly TokenRefSet[]): readonly string[] {
        return sets.map((set) => {
            const type = `TxTokenRef<${JSON.stringify(set.group)}, ${literalUnion(set.paths)}, Entry>`
            let name = this.#aliases.get(type)
            if (name === undefined) {
                name = `GeneratedTokens${this.#aliases.size}`
                this.#aliases.set(type, name)
                this.#lines.push(
                    `export type ${name}<Entry extends string | ProjectEntry = string> = ${type};`
                )
            }
            return name
        })
    }

    /** The file, after every `tokenRefs` call. */
    render(): string {
        const groups = surfaceGroups(this.#surface)
        const capabilities = groups.map(
            ({ group, namespace }) =>
                `  readonly ${JSON.stringify(group)}: GeneratedCapability<${JSON.stringify(namespace.exposure)}, ${JSON.stringify(valueKindOf(namespace.exposure, namespace.keys))}>;`
        )
        return [
            'import type { TxNativeRef, TxTokenRef } from "@tailwind-x/core";',
            'import type { ProjectEntry } from "@tailwind-x/core/internal";',
            '',
            ...this.#documented(
                `The theme namespaces a Token Contract may name, as ${code('tx.defineTokens')} groups: how each is projected (a runtime one takes \`[light, dark]\`) and what its values are. Keyed by namespace and read one key at a time; no union of the names is built.`
            ),
            // One alias per kind of capability: a hundred namespaces share a handful of types.
            'type GeneratedCapability<Exposure extends string, ValueKind extends string> = { readonly exposure: Exposure; readonly valueKind: ValueKind };',
            `export interface GeneratedThemeNamespaceCapabilities {\n${capabilities.join('\n')}${capabilities.length > 0 ? '\n' : ''}}`,
            '',
            renderNativeSurface(this.#surface, this.#documentation),
            '',
            ...this.#lines,
            ...(this.#lines.length > 0 ? [''] : []),
        ].join('\n')
    }

    #documented(line: string): readonly string[] {
        return this.#documentation ? [docBlock([line])] : []
    }
}
