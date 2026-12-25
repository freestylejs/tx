/** A module a stylesheet brings in (a plugin, a config), so that what it throws when Tailwind runs it is told. */

/** Something of a module: what it exports, a member of that, or what one of its functions gives. */
type Part = Readonly<Record<PropertyKey, unknown>>

const isPart = (value: unknown): value is Part =>
    (typeof value === 'object' && value !== null) || typeof value === 'function'

const isCallable = (
    value: unknown
): value is (...given: readonly unknown[]) => unknown =>
    typeof value === 'function'

/** `module` as it is, but that `thrown` hears each call of its functions that throws. */
export function watchedModule(module: unknown, thrown: () => void): unknown {
    const watched = (value: unknown): unknown =>
        isPart(value) ? new Proxy(value, handler) : value
    const handler: ProxyHandler<Part> = {
        get(part, key) {
            const value: unknown = Reflect.get(part, key)
            const fixed = Reflect.getOwnPropertyDescriptor(part, key)
            // What cannot change must be given as it is.
            return fixed?.configurable === false && fixed.writable !== true
                ? value
                : watched(value)
        },
        apply(part, self, given: readonly unknown[]) {
            if (!isCallable(part)) throw new TypeError('not a function')
            try {
                return watched(Reflect.apply(part, self, given))
            } catch (error) {
                thrown()
                throw error
            }
        },
    }
    return watched(module)
}
