/** Structural checks of plain data that crossed a process: each says its type only after it saw every member. */

export type Guard<T> = (value: unknown) => value is T

export const isRecord = (
    value: unknown
): value is Readonly<Record<string, unknown>> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

export const isString: Guard<string> = (value) => typeof value === 'string'

export const isBoolean: Guard<boolean> = (value) => typeof value === 'boolean'

/** A count, or a flag set: what the oracle's numbers are. */
export const isCount: Guard<number> = (value): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0

export const nullable =
    <T>(item: Guard<T>): Guard<T | null> =>
    (value): value is T | null =>
        value === null || item(value)

export const arrayOf =
    <T>(item: Guard<T>): Guard<readonly T[]> =>
    (value): value is readonly T[] =>
        Array.isArray(value) && value.every((element) => item(element))

export const pairOf =
    <A, B>(first: Guard<A>, second: Guard<B>): Guard<readonly [A, B]> =>
    (value): value is readonly [A, B] =>
        Array.isArray(value) &&
        value.length === 2 &&
        first(value[0]) &&
        second(value[1])

export const literalOf =
    <T extends string | boolean>(...members: readonly T[]): Guard<T> =>
    (value): value is T =>
        members.some((member) => member === value)

export const recordOf =
    <T>(fields: { readonly [K in keyof T]-?: Guard<T[K]> }): Guard<T> =>
    (value): value is T => {
        if (!isRecord(value)) return false
        for (const key in fields) if (!fields[key](value[key])) return false
        return true
    }

export const anyOf =
    <A, B>(first: Guard<A>, second: Guard<B>): Guard<A | B> =>
    (value): value is A | B =>
        first(value) || second(value)
