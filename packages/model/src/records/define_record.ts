import { compareUtf8 } from '../text/utf8.ts'

/**
 * Format-1 record schemas (architecture §10.7): one definition gives a record's
 * TypeScript type, a validating decoder, a deterministic encoder and a
 * factory. Store records and the user-code host protocol are all defined
 * here, so no record crosses a process or the disk unchecked.
 */

/** A decoded value failed its schema; `path` names the place (`$.classes[3].key`). */
export class RecordDecodeError extends Error {
    readonly path: string

    constructor(path: string, expected: string, received: unknown) {
        super(`${path}: expected ${expected}, received ${describe(received)}`)
        this.name = 'RecordDecodeError'
        this.path = path
    }
}

function describe(value: unknown): string {
    if (value === null) return 'null'
    if (Array.isArray(value)) return 'an array'
    if (typeof value === 'string')
        return JSON.stringify(
            value.length > 40 ? `${value.slice(0, 40)}…` : value
        )
    return typeof value
}

/** A schema validates an unknown JSON value as `T`. */
export interface Schema<T> {
    readonly expected: string
    parse(value: unknown, path: string): T
}

/** A schema whose key may be absent from its object. */
export interface OptionalSchema<T> extends Schema<T | undefined> {
    readonly optional: true
}

export type Infer<S> = S extends Schema<infer T> ? T : never

type Fields = Readonly<Record<string, Schema<unknown>>>

type OptionalKeys<F extends Fields> = {
    [K in keyof F]: F[K] extends OptionalSchema<unknown> ? K : never
}[keyof F]

/** The object type of a field map: optional schemas give optional keys. */
export type ObjectOf<F extends Fields> = {
    readonly [K in Exclude<keyof F, OptionalKeys<F>>]: Infer<F[K]>
} & {
    readonly [K in OptionalKeys<F>]?: Exclude<Infer<F[K]>, undefined>
}

const primitive = <T>(
    expected: string,
    accepts: (value: unknown) => boolean
): Schema<T> => ({
    expected,
    parse(value, path) {
        if (!accepts(value)) throw new RecordDecodeError(path, expected, value)
        return value as T
    },
})

const STRING = primitive<string>(
    'a string',
    (value) => typeof value === 'string'
)
const NUMBER = primitive<number>(
    'a finite number',
    (value) => typeof value === 'number' && Number.isFinite(value)
)
const INTEGER = primitive<number>('an integer', (value) =>
    Number.isSafeInteger(value)
)
const BOOLEAN = primitive<boolean>(
    'a boolean',
    (value) => typeof value === 'boolean'
)

function isPlainObject(
    value: unknown
): value is Readonly<Record<string, unknown>> {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return false
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

/** `field.deferred()`: an object's field whose value is handed on as received. */
const DEFERRED: Schema<unknown> = {
    expected: 'a value',
    parse: (value) => value,
}

/** Reads a dictionary’s own entry, never a member of its prototype. */
export function ownValue<T>(
    dictionary: Readonly<Record<string, T>>,
    key: string
): T | undefined {
    return Object.hasOwn(dictionary, key) ? dictionary[key] : undefined
}

/** The schema combinators. */
export const field = {
    string: (): Schema<string> => STRING,
    number: (): Schema<number> => NUMBER,
    integer: (): Schema<number> => INTEGER,
    boolean: (): Schema<boolean> => BOOLEAN,

    /** One of the listed literal values. */
    oneOf<const L extends readonly (string | number | boolean)[]>(
        ...values: L
    ): Schema<L[number]> {
        const allowed = new Set<unknown>(values)
        return primitive<L[number]>(
            `one of ${values.map((value) => JSON.stringify(value)).join(', ')}`,
            (value) => allowed.has(value)
        )
    },

    array<T>(item: Schema<T>): Schema<readonly T[]> {
        return {
            expected: `an array of ${item.expected}`,
            parse(value, path) {
                if (!Array.isArray(value))
                    throw new RecordDecodeError(path, this.expected, value)
                const out: T[] = []
                for (let index = 0; index < value.length; index += 1)
                    out.push(item.parse(value[index], `${path}[${index}]`))
                return out
            },
        }
    },

    /** A fixed-length array with a schema per position. */
    tuple<const S extends readonly Schema<unknown>[]>(
        ...items: S
    ): Schema<{ readonly [I in keyof S]: Infer<S[I]> }> {
        return {
            expected: `a tuple of ${items.length}`,
            parse(value, path) {
                if (!Array.isArray(value) || value.length !== items.length)
                    throw new RecordDecodeError(path, this.expected, value)
                return items.map((item, index) =>
                    item.parse(value[index], `${path}[${index}]`)
                ) as { readonly [I in keyof S]: Infer<S[I]> }
            },
        }
    },

    /** A string-keyed dictionary whose values share one schema. */
    dictionary<T>(item: Schema<T>): Schema<Readonly<Record<string, T>>> {
        return {
            expected: `an object of ${item.expected}`,
            parse(value, path) {
                if (!isPlainObject(value))
                    throw new RecordDecodeError(path, this.expected, value)
                // Keys in UTF-8 order; one-step construction keeps large dictionaries on V8’s fast path.
                return Object.fromEntries(
                    Object.keys(value)
                        .sort(compareUtf8)
                        .map(
                            (key) =>
                                [
                                    key,
                                    item.parse(
                                        value[key],
                                        `${path}[${JSON.stringify(key)}]`
                                    ),
                                ] as const
                        )
                )
            },
        }
    },

    /**
     * An object with exactly these keys; unknown keys are rejected. An object with a `deferred` field comes out frozen,
     * its other fields deeply, so a record's freeze never walks the deferred value.
     */
    object<const F extends Fields>(fields: F): Schema<ObjectOf<F>> {
        const keys = Object.keys(fields)
        const known = new Set(keys)
        const deferred = keys.filter((key) => fields[key] === DEFERRED)
        return {
            expected: 'an object',
            parse(value, path) {
                if (!isPlainObject(value))
                    throw new RecordDecodeError(path, this.expected, value)
                for (const key of Object.keys(value))
                    if (!known.has(key))
                        throw new RecordDecodeError(
                            `${path}.${key}`,
                            'no such key',
                            value[key]
                        )
                const out: Record<string, unknown> = {}
                for (const key of keys) {
                    const schema = fields[key]!
                    const present = Object.hasOwn(value, key)
                    if (!present && 'optional' in schema) continue
                    const parsed = schema.parse(value[key], `${path}.${key}`)
                    if (parsed !== undefined) out[key] = parsed
                }
                if (deferred.length > 0) freezeBeside(out, deferred)
                return out as ObjectOf<F>
            },
        }
    },

    /**
     * A value another schema validates later and copies (a host reply's `result`, by the request it answers): handed on
     * as received, and a record never freezes it, since callers read that schema's copy. Only an object's field defers.
     */
    deferred: (): Schema<unknown> => DEFERRED,

    optional<T>(inner: Schema<T>): OptionalSchema<T> {
        return {
            expected: `${inner.expected} or nothing`,
            optional: true,
            parse: (value, path) =>
                value === undefined ? undefined : inner.parse(value, path),
        }
    },

    nullable<T>(inner: Schema<T>): Schema<T | null> {
        return {
            expected: `${inner.expected} or null`,
            parse: (value, path) =>
                value === null ? null : inner.parse(value, path),
        }
    },

    /** One of several object shapes, told apart by a literal tag key. */
    variant<
        const Tag extends string,
        const V extends Readonly<Record<string, Schema<unknown>>>,
    >(tag: Tag, variants: V): Schema<Infer<V[keyof V]>> {
        return {
            expected: `an object tagged by ${tag}`,
            parse(value, path) {
                const kind = isPlainObject(value) ? value[tag] : undefined
                const schema =
                    typeof kind === 'string' ? variants[kind] : undefined
                if (schema === undefined)
                    throw new RecordDecodeError(
                        `${path}.${tag}`,
                        Object.keys(variants).join(' | '),
                        kind
                    )
                return schema.parse(value, path) as Infer<V[keyof V]>
            },
        }
    },
}

/** Freezes `value`, and deeply every field of it but the `deferred` ones. */
function freezeBeside(
    value: Readonly<Record<string, unknown>>,
    deferred: readonly string[]
): void {
    Object.freeze(value)
    for (const key of Object.keys(value))
        if (!deferred.includes(key)) deepFreeze(value[key])
}

function deepFreeze<T>(value: T): T {
    if (
        value !== null &&
        typeof value === 'object' &&
        !Object.isFrozen(value)
    ) {
        Object.freeze(value)
        for (const item of Object.values(value)) deepFreeze(item)
    }
    return value
}

/** A format-1 record type: its schema, codec and factory. */
export interface RecordType<T> {
    readonly name: string
    readonly format: 1
    readonly schema: Schema<T>
    /** A validated, deeply frozen value; a `deferred` field's value is left as given (`field.deferred`). */
    make(value: T): T
    /**
     * Deterministic JSON text: the value is validated first, which writes
     * object keys in schema order and dictionary keys in UTF-8 order, so the
     * same value gives the same bytes on every machine.
     */
    encode(value: T): string
    /**
     * `encode` without running the schema, for a store write of a value this code built (architecture §7): the mirror of
     * `decodeVerified`. The value must already be valid and canonical (object keys in schema order, dictionary keys
     * in UTF-8 order), as `make`, `decode` and TX's own record builders give it; then the text equals `encode`'s.
     * IPC keeps `encode`, because a message crosses a process boundary.
     */
    encodeTrusted(value: T): string
    /** Parses and validates text written by `encode`; throws `RecordDecodeError`. */
    decode(text: string): T
    /**
     * Parses text whose bytes a digest already proved to be this code's own `encode` output (a store record under its
     * code version, architecture §7): the envelope is checked, the schema is not run again. Throws `RecordDecodeError`.
     */
    decodeVerified(text: string): T
    /**
     * Validates an already parsed value (an IPC message) into a deeply frozen one, a `deferred` field's value excepted;
     * throws `RecordDecodeError`.
     */
    from(value: unknown): T
}

interface Envelope {
    readonly format: 1
    readonly record: string
    readonly value: unknown
}

/** Defines a format-1 record named `name` whose value has the given fields. */
export function defineRecord<const F extends Fields>(
    name: string,
    fields: F
): RecordType<ObjectOf<F>> {
    return recordOf(name, field.object(fields))
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        throw new RecordDecodeError('$', 'JSON text', text)
    }
}

/**
 * How a record whose stored form is not its value's shape converts at the store boundary (architecture §7: Level 1's compact
 * form). `toWire` gives a canonical value of the wire schema (object keys in schema order), so `encodeTrusted` equals
 * `encode`. `fromWire` may share one object between several places of the value: records are immutable.
 */
export interface RecordCodec<T, W> {
    toWire(value: T): W
    fromWire(wire: W): T
}

/**
 * A format-1 record kept in a wire form of its own: every method converts at the boundary, so a store reads and writes
 * it as any other record. Its `schema` parses the wire form; never compose it into another record's fields.
 */
export function codecRecord<T, W>(
    name: string,
    wire: Schema<W>,
    codec: RecordCodec<T, W>
): RecordType<T> {
    const stored = recordOf(name, wire)
    return {
        name,
        format: 1,
        schema: {
            expected: wire.expected,
            parse: (value, path) => codec.fromWire(wire.parse(value, path)),
        },
        make: (value) =>
            deepFreeze(codec.fromWire(stored.make(codec.toWire(value)))),
        encode: (value) => stored.encode(codec.toWire(value)),
        encodeTrusted: (value) => stored.encodeTrusted(codec.toWire(value)),
        decode: (text) => deepFreeze(codec.fromWire(stored.decode(text))),
        decodeVerified: (text) => codec.fromWire(stored.decodeVerified(text)),
        from: (value) => deepFreeze(codec.fromWire(stored.from(value))),
    }
}

/** A record type over any schema (a list, a tuple, a tagged union). */
export function recordOf<T>(name: string, schema: Schema<T>): RecordType<T> {
    const envelopeValue = (envelope: unknown): unknown => {
        if (!isPlainObject(envelope))
            throw new RecordDecodeError('$', 'a record envelope', envelope)
        if (envelope.format !== 1)
            throw new RecordDecodeError('$.format', 'format 1', envelope.format)
        if (envelope.record !== name)
            throw new RecordDecodeError(
                '$.record',
                JSON.stringify(name),
                envelope.record
            )
        return envelope.value
    }
    const from = (envelope: unknown): T =>
        deepFreeze(schema.parse(envelopeValue(envelope), '$.value'))
    return {
        name,
        format: 1,
        schema,
        make: (value) => deepFreeze(schema.parse(value, '$')),
        encode: (value) =>
            JSON.stringify({
                format: 1,
                record: name,
                value: schema.parse(value, '$'),
            } satisfies Envelope),
        encodeTrusted: (value) =>
            JSON.stringify({
                format: 1,
                record: name,
                value,
            } satisfies Envelope),
        decode: (text) => from(parseJson(text)),
        decodeVerified: (text) => envelopeValue(parseJson(text)) as T,
        from,
    }
}
