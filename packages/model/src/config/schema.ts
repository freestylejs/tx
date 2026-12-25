/**
 * A small checker for config data: each node knows the values it accepts and reports every value it does not, at its
 * key path, in traversal order. An unknown key is a problem too (TX0001), never inert state: a typo such as `ouput`
 * would otherwise fall back to the default without a word.
 */
import type { TxDiagnostic } from '../diagnostics/diagnostic.ts'
import { TxError } from '../diagnostics/diagnostic.ts'
import { nearestName } from '../text/nearest_name.ts'

/** The problems of one config, in the order they were found. */
export class ConfigProblems {
    readonly #diagnostics: TxDiagnostic[] = []

    report(key: string, message: string, suggestedResolution: string): void {
        this.#diagnostics.push({
            code: 'TX0001',
            message,
            details: { key },
            suggestedResolution,
        })
    }

    get empty(): boolean {
        return this.#diagnostics.length === 0
    }

    /** Throws every problem as one `TxError`, when there is any. */
    throwIfAny(): void {
        const [first, ...rest] = this.#diagnostics
        if (first) throw TxError.of([first, ...rest])
    }
}

/** `a.b`, `a[0]`: the path of a key below `path`. */
export const keyPath = (path: string, key: string): string =>
    path === '' ? key : `${path}.${key}`
export const indexPath = (path: string, index: number): string =>
    `${path}[${index}]`

export function isPlainObject(
    value: unknown
): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A node of the schema: checks one value at `path`. */
export interface ConfigNode {
    check(value: unknown, path: string, problems: ConfigProblems): void
}

/** A leaf: one predicate and the words that describe what it accepts. */
export class LeafNode implements ConfigNode {
    readonly #accepts: (value: unknown) => boolean
    readonly #expected: string

    constructor(accepts: (value: unknown) => boolean, expected: string) {
        this.#accepts = accepts
        this.#expected = expected
    }

    check(value: unknown, path: string, problems: ConfigProblems): void {
        if (!this.#accepts(value))
            problems.report(
                path,
                `${path} must be ${this.#expected}`,
                `Set ${path} to ${this.#expected}, or remove it.`
            )
    }
}

const isNonEmptyString = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0

export const STRING = new LeafNode(isNonEmptyString, 'a non-empty string')
export const BOOLEAN = new LeafNode(
    (value) => typeof value === 'boolean',
    'true or false'
)
export const STRING_LIST = new LeafNode(
    (value) => Array.isArray(value) && value.every(isNonEmptyString),
    'an array of non-empty strings'
)
export const NON_EMPTY_STRING_LIST = new LeafNode(
    (value) =>
        Array.isArray(value) &&
        value.length > 0 &&
        value.every(isNonEmptyString),
    'a non-empty array of non-empty strings'
)

const quoted = (values: readonly string[]): string =>
    values.map((value) => JSON.stringify(value)).join(', ')

/** One of a fixed set of strings. */
export function oneOf(values: readonly string[]): LeafNode {
    return new LeafNode(
        (value) => typeof value === 'string' && values.includes(value),
        values.length === 1
            ? JSON.stringify(values[0])
            : `one of ${quoted(values)}`
    )
}

/**
 * A value that restates an invariant: it may be written, but `weak` would weaken the invariant and is an error with
 * its own message.
 */
export class InvariantNode implements ConfigNode {
    readonly #base: ConfigNode
    readonly #weak: unknown
    readonly #message: string
    readonly #resolution: string

    constructor(
        base: ConfigNode,
        weak: unknown,
        message: string,
        resolution: string
    ) {
        this.#base = base
        this.#weak = weak
        this.#message = message
        this.#resolution = resolution
    }

    check(value: unknown, path: string, problems: ConfigProblems): void {
        if (value === this.#weak)
            problems.report(path, `${path} ${this.#message}`, this.#resolution)
        else this.#base.check(value, path, problems)
    }
}

export interface ObjectOptions {
    /** Keys that must be present. */
    readonly required?: readonly string[]
    /** A check over the whole object, after its keys. */
    readonly also?: (
        value: Readonly<Record<string, unknown>>,
        path: string,
        problems: ConfigProblems
    ) => void
}

/** An object with known keys; every other key is unknown, named with the nearest known key when one is close. */
export class ObjectNode implements ConfigNode {
    readonly fields: Readonly<Record<string, ConfigNode>>
    readonly #options: ObjectOptions

    constructor(
        fields: Readonly<Record<string, ConfigNode>>,
        options: ObjectOptions = {}
    ) {
        this.fields = fields
        this.#options = options
    }

    check(value: unknown, path: string, problems: ConfigProblems): void {
        if (!isPlainObject(value)) {
            problems.report(
                path,
                `${path} must be an object`,
                `Write ${path} as an object, or remove it.`
            )
            return
        }
        for (const [key, item] of Object.entries(value)) {
            const at = keyPath(path, key)
            const field = Object.hasOwn(this.fields, key)
                ? this.fields[key]
                : undefined
            if (field) field.check(item, at, problems)
            else unknownKey(at, key, path, Object.keys(this.fields), problems)
        }
        for (const key of this.#options.required ?? []) {
            if (value[key] === undefined) {
                const at = keyPath(path, key)
                problems.report(at, `${at} is required`, `Add ${at}.`)
            }
        }
        this.#options.also?.(value, path, problems)
    }
}

function unknownKey(
    at: string,
    key: string,
    parent: string,
    known: readonly string[],
    problems: ConfigProblems
): void {
    const nearest = nearestName(key, known)
    const close = nearest === undefined ? undefined : keyPath(parent, nearest)
    problems.report(
        at,
        `unknown config key ${at}${close ? `; did you mean ${close}?` : ''}`,
        close ? `Rename ${at} to ${close}, or remove it.` : `Remove ${at}.`
    )
}

/** A record of user-named keys, each value checked against one node. */
export class RecordNode implements ConfigNode {
    readonly #value: ConfigNode
    readonly #key:
        | ((key: string, path: string, problems: ConfigProblems) => void)
        | undefined

    constructor(
        value: ConfigNode,
        key?: (key: string, path: string, problems: ConfigProblems) => void
    ) {
        this.#value = value
        this.#key = key
    }

    check(value: unknown, path: string, problems: ConfigProblems): void {
        if (!isPlainObject(value)) {
            problems.report(
                path,
                `${path} must be an object`,
                `Write ${path} as an object, or remove it.`
            )
            return
        }
        for (const [key, item] of Object.entries(value)) {
            const at = keyPath(path, key)
            this.#key?.(key, at, problems)
            this.#value.check(item, at, problems)
        }
    }
}

/** An array whose items each match one node. */
export class ListNode implements ConfigNode {
    readonly #item: () => ConfigNode

    /** `item` is late-bound, so a node may list itself (`presets` of a preset). */
    constructor(item: () => ConfigNode) {
        this.#item = item
    }

    check(value: unknown, path: string, problems: ConfigProblems): void {
        if (!Array.isArray(value)) {
            problems.report(
                path,
                `${path} must be an array`,
                `Write ${path} as an array, or remove it.`
            )
            return
        }
        const item = this.#item()
        value.forEach((element, index) =>
            item.check(element, indexPath(path, index), problems)
        )
    }
}

/** `true`/`false`, or an object checked by `object`. */
export class BooleanOrObjectNode implements ConfigNode {
    readonly #object: ObjectNode

    constructor(object: ObjectNode) {
        this.#object = object
    }

    check(value: unknown, path: string, problems: ConfigProblems): void {
        if (typeof value === 'boolean') return
        if (isPlainObject(value)) this.#object.check(value, path, problems)
        else
            problems.report(
                path,
                `${path} must be true, false or an object`,
                `Set ${path} to true, or to an object.`
            )
    }
}
