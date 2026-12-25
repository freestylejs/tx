/** The collections' own methods that look a value up, watched in a process of the oracle's. */

/** A collection's method that looks a value up, and the texts it can find. */
interface Lookup {
    readonly prototype: unknown
    readonly names: readonly string[]
    /** What the collection holds, given the collection and the call's own values. */
    readonly held: (self: unknown, parts: readonly unknown[]) => unknown
    /** The collection looked in: the method's own, or the object a static method is given; `null` for none. */
    readonly collection?: (self: unknown, parts: readonly unknown[]) => unknown
}

const first = (_self: unknown, [object]: readonly unknown[]): unknown => object

const itself = (self: unknown): unknown => self

/** The names of the members of a value, its own and those its prototypes give it, but what every object has. */
export function* namesOf(value: unknown): Iterable<string> {
    let object: unknown = Object(value)
    while (isObject(object) && !COMMON.has(object)) {
        for (const key of Reflect.ownKeys(object))
            if (typeof key === 'string') yield key
        object = Reflect.getPrototypeOf(object)
    }
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
    (typeof value === 'object' && value !== null) || typeof value === 'function'

/** The prototypes of what every program has. */
const COMMON: ReadonlySet<unknown> = new Set([
    Object.prototype,
    Function.prototype,
    Array.prototype,
    String.prototype,
])

const LOOKUPS: readonly Lookup[] = [
    {
        prototype: Map.prototype,
        names: ['get', 'has'],
        held: (self) =>
            self instanceof Map ? Map.prototype.keys.call(self) : [],
    },
    { prototype: Set.prototype, names: ['has'], held: itself },
    {
        prototype: Array.prototype,
        names: ['includes', 'indexOf', 'lastIndexOf'],
        held: itself,
    },
    {
        prototype: Object.prototype,
        names: ['hasOwnProperty', 'propertyIsEnumerable'],
        held: namesOf,
    },
    {
        prototype: Object,
        names: ['hasOwn', 'getOwnPropertyDescriptor'],
        held: (_self, [object]) => namesOf(object),
        collection: first,
    },
    {
        prototype: Object,
        names: ['is'],
        held: (_self, parts) => parts,
        collection: () => null,
    },
    {
        prototype: Reflect,
        names: ['has', 'get', 'getOwnPropertyDescriptor'],
        held: (_self, [object]) => namesOf(object),
        collection: first,
    },
]

/** Tells `looked` each lookup from here on: what it is given, what it can find, and the collection it looks in. */
export function watchLookups(
    looked: (
        parts: readonly unknown[],
        held: () => Iterable<unknown>,
        collection: unknown
    ) => void
): void {
    for (const { prototype, names, held, collection = itself } of LOOKUPS)
        for (const name of names) {
            const method: unknown = Reflect.get(Object(prototype), name)
            if (typeof method !== 'function')
                throw new Error(`no method ${name}`)
            Reflect.defineProperty(Object(prototype), name, {
                configurable: true,
                writable: true,
                value: function (this: unknown, ...parts: unknown[]): unknown {
                    looked(
                        parts,
                        () => {
                            const texts = held(this, parts)
                            return isIterable(texts) ? texts : []
                        },
                        collection(this, parts)
                    )
                    return Reflect.apply(method, this, parts)
                },
            })
        }
}

const isIterable = (value: unknown): value is Iterable<unknown> =>
    typeof value === 'object' && value !== null && Symbol.iterator in value
