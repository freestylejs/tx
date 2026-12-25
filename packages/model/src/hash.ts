import { createHash } from 'node:crypto'
import { compareUtf8 } from './text/utf8.ts'

/** A SHA-256 digest, written `sha256:<hex>`. */
export function sha256(input: string | Uint8Array): string {
    return `sha256:${createHash('sha256').update(input).digest('hex')}`
}

function normalize(value: unknown, seen: Set<object>): unknown {
    if (value === null || typeof value !== 'object') {
        if (typeof value === 'bigint') return value.toString()
        if (typeof value === 'undefined') return { $undefined: true }
        return value
    }
    if (seen.has(value))
        throw new TypeError('stableJson cannot serialize cyclic data')
    seen.add(value)
    try {
        if (Array.isArray(value))
            return value.map((item) => normalize(item, seen))
        if (value instanceof Set)
            return [...value]
                .map((item) => normalize(item, seen))
                .sort((a, b) =>
                    compareUtf8(JSON.stringify(a), JSON.stringify(b))
                )
        if (value instanceof Map)
            return [...value.entries()]
                .map(
                    ([key, item]) =>
                        [String(key), normalize(item, seen)] as const
                )
                .sort((a, b) => compareUtf8(a[0], b[0]))
        const record = value as Record<string, unknown>
        return Object.fromEntries(
            Object.keys(record)
                .sort(compareUtf8)
                .map((key) => [key, normalize(record[key], seen)] as const)
        )
    } finally {
        seen.delete(value)
    }
}

function serializeCompact(value: unknown, seen: Set<unknown>): string {
    if (value === null) return 'null'
    switch (typeof value) {
        case 'string':
            return JSON.stringify(value)
        case 'number':
            return Number.isFinite(value) ? String(value) : 'null'
        case 'boolean':
            return value ? 'true' : 'false'
        case 'bigint':
            return JSON.stringify(value.toString())
        case 'undefined':
            return '{"$undefined":true}'
        case 'function':
        case 'symbol':
            return 'null'
    }
    if (seen.has(value))
        throw new TypeError('stableJson cannot serialize cyclic data')
    seen.add(value)
    try {
        if (Array.isArray(value)) {
            const len = value.length
            if (len === 0) return '[]'
            let out = '[' + serializeCompact(value[0], seen)
            for (let i = 1; i < len; i += 1)
                out += ',' + serializeCompact(value[i], seen)
            return out + ']'
        }
        if (value instanceof Set) {
            if (value.size === 0) return '[]'
            const items: string[] = []
            for (const item of value) items.push(serializeCompact(item, seen))
            items.sort(compareUtf8)
            return '[' + items.join(',') + ']'
        }
        if (value instanceof Map) {
            if (value.size === 0) return '[]'
            const entries: [string, string][] = []
            for (const [key, item] of value.entries())
                entries.push([String(key), serializeCompact(item, seen)])
            entries.sort((left, right) => compareUtf8(left[0], right[0]))
            let out = '['
            for (let i = 0; i < entries.length; i += 1) {
                const entry = entries[i]!
                if (i > 0) out += ','
                out += '[' + JSON.stringify(entry[0]) + ',' + entry[1] + ']'
            }
            return out + ']'
        }
        const record = value as Record<string, unknown>
        const keys = Object.keys(record)
        const len = keys.length
        if (len === 0) return '{}'
        if (len > 1) keys.sort(compareUtf8)
        let out = '{'
        let first = true
        for (let i = 0; i < len; i += 1) {
            const key = keys[i]!
            const item = record[key]
            const itemType = typeof item
            if (itemType === 'function' || itemType === 'symbol') {
                if (key === 'toJSON' && itemType === 'function')
                    return JSON.stringify(normalize(value, new Set()))
                continue
            }
            if (!first) out += ','
            first = false
            out += JSON.stringify(key) + ':' + serializeCompact(item, seen)
        }
        return out + '}'
    } finally {
        seen.delete(value)
    }
}

/**
 * JSON with object keys in UTF-8 order, sets sorted, maps as sorted entry
 * lists, bigints as strings and `undefined` marked: equal data gives equal
 * text on every machine.
 */
export function stableJson(value: unknown, space?: number): string {
    if (space !== undefined)
        return JSON.stringify(normalize(value, new Set()), null, space)
    if (typeof value === 'function' || typeof value === 'symbol')
        return JSON.stringify(value)
    return serializeCompact(value, new Set())
}

/** The digest of a value's stable JSON. */
export function hashObject(value: unknown): string {
    return sha256(stableJson(value))
}
