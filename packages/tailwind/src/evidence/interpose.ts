/**
 * Observing calls of a Tailwind object's method without changing what it does: an own property that reports each
 * call's arguments, then calls the original. The returned function puts the object back exactly as it was.
 */
export function interpose(
    target: object,
    name: string,
    observe: (args: readonly unknown[]) => void
): () => void {
    const own = Object.getOwnPropertyDescriptor(target, name)
    const original: unknown = Reflect.get(target, name)
    if (typeof original !== 'function')
        throw new TypeError(`${name} is not a function`)
    Object.defineProperty(target, name, {
        configurable: true,
        writable: true,
        value(this: unknown, ...args: unknown[]) {
            observe(args)
            return Reflect.apply(original, this, args)
        },
    })
    return () => {
        if (own === undefined) Reflect.deleteProperty(target, name)
        else Object.defineProperty(target, name, own)
    }
}

/** The strings of a namespace argument: Tailwind passes a string, an array or (4.0/4.1 `@utility`) a Set. */
export function namespaceList(argument: unknown): string[] {
    if (typeof argument === 'string') return [argument]
    if (
        argument !== null &&
        typeof argument === 'object' &&
        Symbol.iterator in argument
    )
        return Array.from(argument as Iterable<unknown>, String)
    return []
}
