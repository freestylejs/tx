import type { Range, ValueItem } from '@tailwind-x/frontend'
import { directionGroupOf, type TxErrorCode } from '@tailwind-x/model'
import { writtenCandidate } from './candidate.ts'
import type { Designator } from './designator.ts'
import type { StateFacts } from './facts.ts'
import type { TokenReferences } from './themes/token_refs.ts'
import {
    cssVariableName,
    type VariableCall,
    type VariableRoots,
} from './variables.ts'

/** One class of a string that holds several: as written, and the candidate it makes at the variant path. */
export interface WrittenPart {
    readonly written: string
    readonly candidate: string
}

/** What one item of a key's value stands for at a variant path. */
export type Materialized =
    /** A candidate to check against its facts; `written` is how messages quote it. */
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
    /** Nothing: the problem is reported where it was declared. */
    | { readonly kind: 'none' }

/**
 * The items of a key's value (keys-and-merging §5): a class string and `tx.css.raw("…")` are candidates as written; a
 * variable's `.ref` materializes `<root>-(--tx-<namespace>-<name>)` on the root its key selects, and `tx.member(P, ref)`
 * on the root that a contract allowing `P` alone admits. The materialized class is the declaration key's, so a write
 * under another key fails the builder's key check (TX1203). A token materializes `<root>-<name>` on the root of the key
 * it is written under (`TokenReferences`). Shared by the prefetch and the builder.
 */
export class ItemMaterializer {
    readonly #designator: Designator
    readonly #state: StateFacts
    readonly #roots: VariableRoots
    readonly #namespace: string
    readonly #tokens: TokenReferences

    constructor(
        designator: Designator,
        state: StateFacts,
        roots: VariableRoots,
        namespace: string,
        tokens: TokenReferences
    ) {
        this.#designator = designator
        this.#state = state
        this.#roots = roots
        this.#namespace = namespace
        this.#tokens = tokens
    }

    /** A class string or a raw class as written at `path`, without resolving references. */
    written(item: ValueItem, path: readonly string[]): Materialized | null {
        if (item.kind !== 'class' && item.kind !== 'raw') return null
        if (item.value.length === 0 || /\s/u.test(item.value))
            return {
                kind: 'problem',
                code: 'TX1201',
                message: `"${item.value}" is not one class: write one class per string, several in an array.`,
                range: item.range,
            }
        return {
            kind: 'candidate',
            candidate: writtenCandidate(path, item.value, this.#state.prefix),
            written: item.value,
            range: item.range,
        }
    }

    /** The classes a string of several names (TX1201), each once, in written order; none for any other item. */
    parts(item: ValueItem, path: readonly string[]): WrittenPart[] {
        if (item.kind !== 'class' && item.kind !== 'raw') return []
        if (!/\s/u.test(item.value)) return []
        const written = item.value.split(/\s+/u).filter((part) => part !== '')
        return [...new Set(written)].map((part) => ({
            written: part,
            candidate: writtenCandidate(path, part, this.#state.prefix),
        }))
    }

    /**
     * The candidates of a key's value at `path`, each once, in written order: an array value is one bundle (keys-and-merging
     * §4.7), and the session asks the host for its stylesheet order under this list (TX1211).
     */
    bundle(
        module: string,
        values: readonly ValueItem[],
        path: readonly string[],
        key: string
    ): string[] {
        const out = new Set<string>()
        for (const item of values) {
            const materialized = this.materialize(module, item, path, key)
            if (materialized.kind === 'candidate')
                out.add(materialized.candidate)
        }
        return [...out]
    }

    /** Whether the item reads a `tx.css.variable()` (a Style Contract takes none: TX1305). */
    readsVariable(module: string, item: ValueItem): boolean {
        if (item.kind !== 'ref' && item.kind !== 'member') return false
        const target = this.#designator.designate(module, item.ref)
        return target.kind === 'variableRef' || target.kind === 'variable'
    }

    /** The classes a token reference written under `key` may materialize, asked before compiling (no facts needed). */
    tokenProbes(module: string, item: ValueItem, key: string): string[] {
        if (item.kind !== 'ref' && item.kind !== 'member') return []
        const target = this.#designator.designate(module, item.ref)
        return target.kind === 'token' ? this.#tokens.probes(target, key) : []
    }

    /** What the item stands for at `path` under `key`; references need their probes' facts. */
    materialize(
        module: string,
        item: ValueItem,
        path: readonly string[],
        key: string
    ): Materialized {
        const written = this.written(item, path)
        if (written !== null) return written
        if (item.kind !== 'ref' && item.kind !== 'member')
            return { kind: 'none' }
        const target = this.#designator.designate(module, item.ref)
        const range = item.range
        switch (target.kind) {
            case 'variableRef':
                return this.#variable(
                    target.call,
                    item.kind === 'member' ? item.property : null,
                    path,
                    range
                )
            case 'token':
                return this.#tokens.materialize(
                    target,
                    key,
                    item.kind === 'member' ? item.property : null,
                    path,
                    range
                )
            case 'tokenGroup':
                return problem(
                    'TX1006',
                    `A key takes one token, not the group ${target.path.join('.')}: name a token of it.`,
                    range
                )
            case 'variable':
                return problem(
                    'TX1006',
                    `A style reads a variable as .ref: write ${target.call.declaration ?? 'variable'}.ref.`,
                    range
                )
            case 'foreign':
                return problem(
                    'TX1701',
                    `The value belongs to ${target.module}, a module of another entry: a variable is used in its own entry.`,
                    range
                )
            case 'runtime':
                return problem(
                    'TX1001',
                    'A key takes a class, a tx.css.variable() .ref or a token; this value is not static.',
                    range
                )
            case 'invalid':
                return problem(
                    target.code,
                    `Not a value of a key: ${target.reason}.`,
                    range
                )
            default:
                return problem(
                    'TX1006',
                    `A key takes a class, a tx.css.variable() .ref or a token, not a ${target.kind}.`,
                    range
                )
        }
    }

    #variable(
        call: VariableCall,
        direction: { readonly value: string; readonly range: Range } | null,
        path: readonly string[],
        range: Range
    ): Materialized {
        const name = cssVariableName(this.#namespace, call)
        if (name === null || call.key === null) return { kind: 'none' }
        const key = call.key.value
        if (
            direction !== null &&
            (directionGroupOf(direction.value) !== key ||
                direction.value === key)
        )
            return problem(
                'TX1203',
                `"${direction.value}" is not a direction of ${key}: tx.member() names one of its directional properties.`,
                direction.range
            )
        const root = this.#roots.root(key, direction?.value ?? null)
        if (root === null)
            return direction === null
                ? { kind: 'none' }
                : problem(
                      'TX1263',
                      `No utility of ${key} carries ${name} for ${direction.value} alone: roots tried: ${this.#roots.tried(key).join(', ') || 'none'}.`,
                      range
                  )
        const literal = this.#roots.literal(root, name)
        return {
            kind: 'candidate',
            candidate: writtenCandidate(path, literal, this.#state.prefix),
            written: literal,
            range,
        }
    }
}

const problem = (
    code: TxErrorCode,
    message: string,
    range: Range
): Materialized => ({ kind: 'problem', code, message, range })
