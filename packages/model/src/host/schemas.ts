import {
    field,
    RecordDecodeError,
    type Schema,
} from '../records/define_record.ts'

/** Schema helpers the host protocol needs beyond `field`. */

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

/** Any JSON value (a `tx.config` default export): objects, arrays, strings, finite numbers, booleans, null. */
export const jsonValue: Schema<unknown> = {
    expected: 'a JSON value',
    parse(value, path) {
        if (
            value === null ||
            typeof value === 'string' ||
            typeof value === 'boolean'
        )
            return value
        if (typeof value === 'number') {
            if (!Number.isFinite(value))
                throw new RecordDecodeError(path, this.expected, value)
            return value
        }
        if (Array.isArray(value))
            return value.map((item, index) =>
                this.parse(item, `${path}[${index}]`)
            )
        if (isRecord(value)) {
            const prototype = Object.getPrototypeOf(value)
            if (prototype !== Object.prototype && prototype !== null)
                throw new RecordDecodeError(path, this.expected, value)
            return Object.fromEntries(
                Object.entries(value).map(
                    ([key, item]) =>
                        [key, this.parse(item, `${path}.${key}`)] as const
                )
            )
        }
        throw new RecordDecodeError(path, this.expected, value)
    },
}

/** A value validated later by another schema (a reply's `result`, by the request it answers), which copies it. */
export const deferred: Schema<unknown> = field.deferred()

/** One of two object shapes told apart by a boolean tag (`ok: true` / `ok: false`). */
export function byFlag<A, B>(
    tag: string,
    whenTrue: Schema<A>,
    whenFalse: Schema<B>
): Schema<A | B> {
    return {
        expected: `an object tagged by ${tag}`,
        parse(value, path) {
            const flag = isRecord(value) ? value[tag] : undefined
            if (flag === true) return whenTrue.parse(value, path)
            if (flag === false) return whenFalse.parse(value, path)
            throw new RecordDecodeError(`${path}.${tag}`, 'true or false', flag)
        },
    }
}
