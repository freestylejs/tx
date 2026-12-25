import { RecordDecodeError } from './define_record.ts'

/** One part of a value's key (`ValueTable`): a text, a flag, a count, or `null` for an absent text. */
export type KeyPart = string | number | boolean | null

/** Where a table's key function writes a value's parts, first to last. */
export interface ValueKey {
    part(part: KeyPart): void
}

/** A trie node: each part names the next node, or the index of a value when it is the key's last part. */
type KeyNode = Map<KeyPart, KeyNode | number>

/** No part written yet: a sentinel no part equals. */
const START = Symbol('no key part yet')

const prefixError = () => new Error('a value key is a prefix of another')

/** Walks one key down a trie: each part names a node once the next part is written, the last names the index. */
class KeyCursor implements ValueKey {
    readonly #root: KeyNode = new Map()
    #node: KeyNode = this.#root
    #last: KeyPart | typeof START = START

    start(): this {
        this.#node = this.#root
        this.#last = START
        return this
    }

    part(part: KeyPart): void {
        if (this.#last !== START) {
            let next = this.#node.get(this.#last)
            if (next === undefined)
                this.#node.set(this.#last, (next = new Map()))
            else if (typeof next === 'number') throw prefixError()
            this.#node = next
        }
        this.#last = part
    }

    /** The index the key names; a new key is given `next`. */
    end(next: number): number {
        if (this.#last === START) throw new Error('a value key has no part')
        const found = this.#node.get(this.#last)
        if (typeof found === 'number') return found
        if (found !== undefined) throw prefixError()
        this.#node.set(this.#last, next)
        return next
    }
}

/**
 * Equal values kept once, for a record's compact store form (architecture §7): each distinct value is named by the index of
 * its first occurrence, so the same input gives the same table on every machine.
 *
 * A value is found by its key, the parts its table's key function writes, in a trie keyed by the parts themselves: no
 * text is built per value. Parts compare as `Map` keys do: texts by content, flags and `null` by value, integers by
 * value with `-0` equal to `0`, as their JSON texts compare. A key function writes every field of a valid, canonical
 * value of its shape (what a record codec's `toWire` is given) at a fixed place, each list's length before its items,
 * so no key is a prefix of another and two values share a key exactly when their JSON texts are equal: the table is
 * the one JSON text would give.
 */
export class ValueTable<T> {
    readonly values: T[] = []
    readonly #key: (value: T, key: ValueKey) => void
    readonly #cursor = new KeyCursor()

    /** `key` writes a value's parts. Each part is a trie level, so parts with few distinct values go first. */
    constructor(key: (value: T, key: ValueKey) => void) {
        this.#key = key
    }

    /** The index of `value`, added on its first occurrence. */
    indexOf(value: T): number {
        const cursor = this.#cursor.start()
        this.#key(value, cursor)
        const index = cursor.end(this.values.length)
        if (index === this.values.length) this.values.push(value)
        return index
    }
}

/** A record’s immutable array values may already be shared before the structural table sees them. */
export class SharedArrayTable<
    T extends readonly unknown[],
> extends ValueTable<T> {
    readonly #indices = new WeakMap<T, number>()

    override indexOf(value: T): number {
        const known = this.#indices.get(value)
        if (known !== undefined) return known
        const index = super.indexOf(value)
        this.#indices.set(value, index)
        return index
    }
}

/** The value a stored index names in `table`; an index outside it is a decode error at `path`. */
export function tableValue<T>(
    table: readonly T[],
    index: number,
    path: string
): T {
    const value = table[index]
    if (value === undefined)
        throw new RecordDecodeError(
            path,
            `an index below ${table.length}`,
            index
        )
    return value
}
