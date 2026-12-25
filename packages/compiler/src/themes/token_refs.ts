import type { Range } from '@tailwind-x/frontend'
import {
    type ClassFact,
    directionGroupOf,
    type ThemeProjection,
    tokenCandidate,
    tokenQualifies,
    type TxErrorCode,
    widestRoot,
} from '@tailwind-x/model'
import { writtenCandidate } from '../candidate.ts'
import type { Designation } from '../designator.ts'
import type { FactSource, StateFacts } from '../facts.ts'
import { groupNamespace, leafName, themeVariable } from './names.ts'

/** A token reference as the designator gives it. */
export type TokenDesignation = Designation & { readonly kind: 'token' }

/** What a token reference under a key stands for (`items.ts` `Materialized`). */
export type TokenMaterialized =
    | {
          readonly kind: 'candidate'
          readonly candidate: string
          readonly written: string
          readonly range: Range
      }
    | {
          readonly kind: 'problem'
          readonly code: TxErrorCode
          readonly message: string
          readonly range: Range
      }
    | { readonly kind: 'none' }

/**
 * Tokens under keys (keys-and-merging §5): a token of namespace `--N` written under key `K` becomes the class
 * `<root>-<name>` of a root of `K` that requests `--N` among its value theme keys, whose class has the key (and, for
 * `tx.member(P, token)`, is admitted for `P` alone); `widestRoot` chooses among them. The candidates of every such root
 * are asked before compiling, so the choice reads facts only (model `tokenQualifies`, shared with typegen).
 */
export class TokenReferences {
    readonly #state: StateFacts
    readonly #facts: FactSource | null
    readonly #projected: ReadonlySet<string>
    readonly #memo = new Map<string, string | null>()

    /** `facts` is `null` while only the candidates are listed (the prefetch's first round). */
    constructor(
        state: StateFacts,
        facts: FactSource | null,
        theme: ThemeProjection
    ) {
        this.#state = state
        this.#facts = facts
        this.#projected = new Set(
            theme.tokens.map((token) =>
                themeVariable(token.namespace, token.name)
            )
        )
    }

    /** Every class the token makes on a root of `key` that takes its namespace, as written under the prefix. */
    probes(target: TokenDesignation, key: string): string[] {
        const token = this.#token(target)
        if (token === null) return []
        return this.#roots(key, token.namespace).map((root) =>
            tokenCandidate(this.#state.prefix, root, token.name)
        )
    }

    /** The class a token reference written under `key` (aimed at `direction`) materializes at `path`. */
    materialize(
        target: TokenDesignation,
        key: string,
        direction: { readonly value: string; readonly range: Range } | null,
        path: readonly string[],
        range: Range
    ): TokenMaterialized {
        const token = this.#token(target)
        // A token the projection lacks is reported where it is declared (its family or contract failed).
        if (token === null) return { kind: 'none' }
        const variable = themeVariable(token.namespace, token.name)
        if (
            direction !== null &&
            (directionGroupOf(direction.value) !== key ||
                direction.value === key)
        )
            return {
                kind: 'problem',
                code: 'TX1203',
                message: `"${direction.value}" is not a direction of ${key}: tx.member() names one of its directional properties.`,
                range: direction.range,
            }
        const root = this.#root(key, direction?.value ?? null, token)
        if (root === null) {
            const tried = this.#roots(key, token.namespace)
            return {
                kind: 'problem',
                code: 'TX1263',
                message: `No utility of ${key} carries ${variable}${direction === null ? '' : ` for ${direction.value} alone`}: ${tried.length === 0 ? `no root of ${key} takes ${token.namespace}` : `roots tried: ${tried.join(', ')}`}.`,
                range,
            }
        }
        const literal = tokenCandidate(this.#state.prefix, root, token.name)
        return {
            kind: 'candidate',
            candidate: writtenCandidate(path, literal, this.#state.prefix),
            written: literal,
            range,
        }
    }

    /** The namespace and normalized name of a projected token, or `null` when the projection lacks it. */
    #token(
        target: TokenDesignation
    ): { readonly namespace: string; readonly name: string } | null {
        const [group, ...rest] = target.path
        const named = leafName(rest)
        if (group === undefined || !named.ok) return null
        const namespace = groupNamespace(group)
        return this.#projected.has(themeVariable(namespace, named.name))
            ? { namespace, name: named.name }
            : null
    }

    /** The roots of `key` that request `namespace`, in the key's root order. */
    #roots(key: string, namespace: string): string[] {
        const taking = new Set(this.#state.tokenRoots(namespace))
        return this.#state.rootsOf(key).filter((root) => taking.has(root))
    }

    #root(
        key: string,
        direction: string | null,
        token: { readonly namespace: string; readonly name: string }
    ): string | null {
        const id = [key, direction ?? '', token.namespace, token.name].join(
            '\u0000'
        )
        const known = this.#memo.get(id)
        if (known !== undefined) return known
        const qualifying: { root: string; fact: ClassFact }[] = []
        for (const root of this.#roots(key, token.namespace)) {
            const candidate = tokenCandidate(
                this.#state.prefix,
                root,
                token.name
            )
            const answer = this.#facts?.fact(candidate)
            if (answer === undefined)
                throw new Error(
                    `the token class "${candidate}" was not loaded before compiling`
                )
            if (answer.ok && tokenQualifies(answer.used.fact, key, direction))
                qualifying.push({ root, fact: answer.used.fact })
        }
        const widest = widestRoot(qualifying)
        this.#memo.set(id, widest)
        return widest
    }
}
