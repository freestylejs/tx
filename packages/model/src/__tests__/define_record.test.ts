import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
    defineRecord,
    field,
    recordOf,
    RecordDecodeError,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'

const Fact = defineRecord('test-fact', {
    candidate: field.string(),
    order: field.integer(),
    key: field.nullable(field.string()),
    cells: field.array(field.string()),
    flags: field.optional(field.oneOf('narrower', 'narrowable')),
    readers: field.dictionary(field.array(field.string())),
})

const value = {
    candidate: 'p-4',
    order: 3,
    key: 'padding',
    cells: ['paddingTop'],
    readers: { '--b': ['gap'], '--a': ['margin'] },
}

describe('defineRecord', () => {
    test('encode and decode round-trip, deeply frozen', () => {
        const decoded = Fact.decode(Fact.encode(value))
        assert.deepEqual(decoded, value)
        assert.ok(Object.isFrozen(decoded) && Object.isFrozen(decoded.cells))
        assert.ok(Object.isFrozen(Fact.make(value).readers))
    })

    test('the encoding is the same for every producer: schema key order, dictionary keys in UTF-8 order', () => {
        const reordered = {
            readers: { '--a': ['margin'], '--b': ['gap'] },
            cells: ['paddingTop'],
            key: 'padding',
            order: 3,
            candidate: 'p-4',
        }
        assert.equal(Fact.encode(reordered), Fact.encode(value))
        assert.match(
            Fact.encode(value),
            /^\{"format":1,"record":"test-fact","value":\{"candidate"/u
        )
    })

    test('a large parsed dictionary retains fast properties, even when frozen', () => {
        // V8 intrinsics are confined to a child process, not the Vitest worker.
        const schema = new URL('../records/define_record.ts', import.meta.url)
        const probe = spawnSync(
            process.execPath,
            [
                '--allow-natives-syntax',
                '--input-type=module',
                '-e',
                `import assert from 'node:assert/strict'
            import { field, recordOf } from ${JSON.stringify(schema.href)}
            const Dictionary = recordOf('dictionary', field.dictionary(field.string()))
            const input = Object.fromEntries(Array.from({ length: 419 }, (_, i) => ['key-' + i, String(i)]))
            const parsed = Dictionary.schema.parse(input, '$')
            assert.equal(%HasFastProperties(parsed), true, 'parsed dictionary has fast properties')
            assert.equal(%HasFastProperties(Dictionary.make(input)), true, 'frozen dictionary has fast properties')
            assert.deepEqual(parsed, input)`,
            ],
            { encoding: 'utf8' }
        )
        assert.equal(probe.status, 0, probe.stderr)
    })

    test('dictionary keys including __proto__ are own data properties in canonical order', () => {
        const input = { z: ['last'], ['__proto__']: ['value'], a: ['first'] }
        const dictionary = field.dictionary(field.array(field.string()))
        const parsed = dictionary.parse(input, '$')
        assert.equal(Object.getPrototypeOf(parsed), Object.prototype)
        assert.deepEqual(Object.keys(parsed), ['__proto__', 'a', 'z'])
        assert.deepEqual(Object.getOwnPropertyDescriptor(parsed, '__proto__'), {
            value: ['value'],
            writable: true,
            enumerable: true,
            configurable: true,
        })
        assert.deepEqual(parsed, input)
        const record = recordOf('dictionary', dictionary)
        const made = record.make(input)
        assert.equal(record.encodeTrusted(made), record.encode(input))
        assert.deepEqual(record.decode(record.encode(input)), input)
        assert.ok(Object.isFrozen(made['__proto__']))
    })

    test('an optional key may be absent or present; undefined is not written', () => {
        assert.equal(
            Fact.decode(Fact.encode({ ...value, flags: 'narrower' })).flags,
            'narrower'
        )
        assert.doesNotMatch(
            Fact.encode({
                ...value,
                flags: undefined,
            } as unknown as typeof value),
            /flags/u
        )
    })

    test('encodeTrusted writes the text encode writes for a valid canonical value, and skips only the schema', () => {
        const canonical = Fact.make(value)
        assert.equal(Fact.encodeTrusted(canonical), Fact.encode(value))
        assert.equal(
            Fact.encodeTrusted(Fact.make({ ...value, flags: 'narrowable' })),
            Fact.encode({ ...value, flags: 'narrowable' })
        )
        assert.deepEqual(Fact.decode(Fact.encodeTrusted(canonical)), value)
        // Nothing else is skipped or added: an invalid value is written as given (a store write's caller vouches for
        // it), and key order is the caller's, which is why the value must already be canonical.
        const invalid = {
            ...canonical,
            order: 'three',
        } as unknown as typeof value
        assert.throws(() => Fact.encode(invalid), RecordDecodeError)
        assert.match(Fact.encodeTrusted(invalid), /"order":"three"/u)
        const orderFirst: Record<string, unknown> = { order: 3 }
        Object.assign(orderFirst, canonical)
        assert.notEqual(
            Fact.encodeTrusted(orderFirst as typeof value),
            Fact.encode(value)
        )
    })

    test('decodeVerified reads digest-authenticated text: the envelope is checked, the schema is not re-run', () => {
        assert.deepEqual(Fact.decodeVerified(Fact.encode(value)), value)
        assert.throws(
            () =>
                Fact.decodeVerified(
                    JSON.stringify({ format: 1, record: 'other', value })
                ),
            RecordDecodeError
        )
        assert.throws(
            () =>
                Fact.decodeVerified(
                    JSON.stringify({ format: 2, record: 'test-fact', value })
                ),
            RecordDecodeError
        )
        assert.throws(
            () => Fact.decodeVerified('{"truncated'),
            RecordDecodeError
        )
    })

    test('a mismatch names its path', () => {
        const reject = (text: string, path: string) =>
            assert.throws(
                () => Fact.decode(text),
                (error: unknown) => {
                    assert.ok(error instanceof RecordDecodeError)
                    assert.equal(error.path, path)
                    return true
                }
            )
        const envelope = (inner: unknown) =>
            JSON.stringify({ format: 1, record: 'test-fact', value: inner })
        reject(envelope({ ...value, cells: ['a', 2] }), '$.value.cells[1]')
        reject(
            envelope({ ...value, readers: { z: [2], a: [3] } }),
            '$.value.readers["a"][0]'
        )
        reject(envelope({ ...value, extra: true }), '$.value.extra')
        reject(envelope({ ...value, order: 1.5 }), '$.value.order')
        reject(envelope({ ...value, flags: 'wide' }), '$.value.flags')
        reject(
            JSON.stringify({ format: 2, record: 'test-fact', value }),
            '$.format'
        )
        reject(
            JSON.stringify({ format: 1, record: 'other', value }),
            '$.record'
        )
        reject('{"truncated', '$')
    })

    test('recordOf types any schema; variants are told apart by their tag', () => {
        const Message = recordOf(
            'test-message',
            field.variant('kind', {
                build: field.object({
                    kind: field.oneOf('build'),
                    candidates: field.array(field.string()),
                }),
                reset: field.object({ kind: field.oneOf('reset') }),
            })
        )
        const build = Message.decode(
            Message.encode({ kind: 'build', candidates: ['p-4'] })
        )
        assert.deepEqual(build, { kind: 'build', candidates: ['p-4'] })
        assert.throws(
            () =>
                Message.from({
                    format: 1,
                    record: 'test-message',
                    value: { kind: 'stop' },
                }),
            RecordDecodeError
        )
        const Pair = recordOf(
            'test-pair',
            field.tuple(field.string(), field.integer())
        )
        assert.deepEqual(Pair.decode(Pair.encode(['a', 1])), ['a', 1])
    })

    test('a deferred field is handed on as received and left unfrozen; everything else is frozen', () => {
        const Reply = recordOf(
            'test-reply',
            field.object({
                id: field.integer(),
                failure: field.nullable(
                    field.object({ reasons: field.array(field.string()) })
                ),
                result: field.deferred(),
            })
        )
        const result = { css: ['.p-4{}'], nested: { files: ['a.css'] } }
        const reply = Reply.from({
            format: 1,
            record: 'test-reply',
            value: { id: 1, failure: { reasons: ['r'] }, result },
        })
        assert.equal(reply.result, result)
        assert.ok(!Object.isFrozen(result) && !Object.isFrozen(result.nested))
        assert.ok(Object.isFrozen(reply))
        assert.ok(
            Object.isFrozen(reply.failure) &&
                Object.isFrozen(reply.failure?.reasons)
        )
        assert.throws(() => {
            ;(reply as { id: number }).id = 2
        }, TypeError)
        // The same holds for a value made here, and a record without a deferred field is frozen through.
        const made = Reply.make({ id: 2, failure: null, result })
        assert.ok(Object.isFrozen(made) && !Object.isFrozen(made.result))
        const plain = Fact.from({ format: 1, record: 'test-fact', value })
        assert.ok(Object.isFrozen(plain.readers['--a']))
    })
})
