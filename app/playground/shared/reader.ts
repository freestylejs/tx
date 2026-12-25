// Reads a value that crossed a boundary (a WebSocket frame, a process message,
// a JSON file, a share fragment) into an exact type. `unknown` exists only
// here, before the check: every accessor either returns the typed member or
// throws a `ReadError` that names the path of what is wrong.

export class ReadError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'ReadError'
    }
}

type Members = Readonly<Record<string, unknown>>

function isMembers(value: unknown): value is Members {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export class Reader {
    readonly #value: unknown
    readonly #path: string

    private constructor(value: unknown, path: string) {
        this.#value = value
        this.#path = path
    }

    static of(value: unknown, path = '$'): Reader {
        return new Reader(value, path)
    }

    /** Parses JSON text; text that is not JSON is a `ReadError`. */
    static json(text: string, path = '$'): Reader {
        try {
            const parsed: unknown = JSON.parse(text)
            return new Reader(parsed, path)
        } catch {
            throw new ReadError(`${path} is not JSON`)
        }
    }

    get path(): string {
        return this.#path
    }

    #fail(expected: string, at: string = this.#path): never {
        throw new ReadError(`${at} must be ${expected}`)
    }

    #members(): Members {
        if (!isMembers(this.#value)) this.#fail('an object')
        return this.#value
    }

    #at(key: string): string {
        return `${this.#path}.${key}`
    }

    /** Whether the member exists (and is not `undefined`). */
    has(key: string): boolean {
        return this.#members()[key] !== undefined
    }

    // The value itself.

    asString(): string {
        if (typeof this.#value !== 'string') this.#fail('a string')
        return this.#value
    }

    asNumber(): number {
        if (typeof this.#value !== 'number' || !Number.isFinite(this.#value))
            this.#fail('a number')
        return this.#value
    }

    asBoolean(): boolean {
        if (typeof this.#value !== 'boolean') this.#fail('a boolean')
        return this.#value
    }

    asTrue(): true {
        if (this.#value !== true) this.#fail('true')
        return true
    }

    /** Whether the value is a string. */
    isString(): boolean {
        return typeof this.#value === 'string'
    }

    /** Whether the value is an object (not an array, not null). */
    isObject(): boolean {
        return isMembers(this.#value)
    }

    isNull(): boolean {
        return this.#value === null
    }

    /** One of `allowed`, compared by value. */
    asLiteral<T extends string | number>(allowed: readonly T[]): T {
        const found = allowed.find((candidate) => candidate === this.#value)
        if (found === undefined) this.#fail(`one of ${allowed.join(', ')}`)
        return found
    }

    asArray<T>(read: (item: Reader) => T): T[] {
        const value = this.#value
        if (!Array.isArray(value)) this.#fail('an array')
        return value.map((item: unknown, index) =>
            read(new Reader(item, `${this.#path}[${index}]`))
        )
    }

    /** Every member, read by `read`, in key order. */
    asRecord<T>(read: (member: Reader) => T): Record<string, T> {
        const members = this.#members()
        return Object.fromEntries(
            Object.entries(members).map(([key, member]) => [
                key,
                read(new Reader(member, this.#at(key))),
            ])
        )
    }

    // A member.

    child(key: string): Reader {
        const members = this.#members()
        const member = members[key]
        if (member === undefined) this.#fail('present', this.#at(key))
        return new Reader(member, this.#at(key))
    }

    optionalChild(key: string): Reader | undefined {
        const member = this.#members()[key]
        return member === undefined
            ? undefined
            : new Reader(member, this.#at(key))
    }

    string(key: string): string {
        return this.child(key).asString()
    }

    optionalString(key: string): string | undefined {
        return this.optionalChild(key)?.asString()
    }

    number(key: string): number {
        return this.child(key).asNumber()
    }

    boolean(key: string): boolean {
        return this.child(key).asBoolean()
    }

    strings(key: string): string[] {
        return this.child(key).asArray((item) => item.asString())
    }

    optionalStrings(key: string): string[] | undefined {
        return this.optionalChild(key)?.asArray((item) => item.asString())
    }

    literal<T extends string | number>(key: string, allowed: readonly T[]): T {
        return this.child(key).asLiteral(allowed)
    }

    /** The `type` member of a message: its discriminant. */
    tag(key = 'type'): string {
        return this.string(key)
    }

    /** `null` when the member is `null`, else `read` of it. */
    nullable<T>(key: string, read: (member: Reader) => T): T | null {
        const member = this.child(key)
        return member.isNull() ? null : read(member)
    }

    /** A string-to-string record, as a JSON file of file contents is. */
    stringRecord(): Record<string, string> {
        return this.asRecord((member) => member.asString())
    }
}
