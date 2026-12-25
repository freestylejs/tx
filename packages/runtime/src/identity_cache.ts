/**
 * A nested WeakMap over an identity sequence (the flattened residual inputs
 * of one call, in order). A node is reachable only while the key it hangs
 * from is alive, so the cache is bounded by the sequences the application
 * actually holds. `v` holds a node's value, `c` its children; the short names
 * are part of the shipped byte budget.
 */
export interface IdentityNode<T> {
    v?: T
    c?: WeakMap<object, IdentityNode<T>>
}

export function lookupIdentity<T>(
    root: WeakMap<object, IdentityNode<T>>,
    sequence: readonly object[]
): T | undefined {
    let node = root.get(sequence[0]!)
    for (let index = 1; node && index < sequence.length; index += 1)
        node = node.c?.get(sequence[index]!)
    return node?.v
}

/**
 * The root node of a sequence is also its promotion state: a sequence is
 * cached only after its first key was seen in an earlier call. A fresh object
 * passed to `props` (a new identity every call) therefore never builds a
 * chain that is collected immediately.
 */
export function storeIdentity<T>(
    root: WeakMap<object, IdentityNode<T>>,
    sequence: readonly object[],
    value: T
): void {
    const first = sequence[0]!
    let node = root.get(first)
    if (node === undefined) {
        root.set(first, {})
        return
    }
    for (let index = 1; index < sequence.length; index += 1) {
        let children: WeakMap<object, IdentityNode<T>> | undefined = node.c
        if (children === undefined) {
            children = new WeakMap()
            node.c = children
        }
        let child = children.get(sequence[index]!)
        if (child === undefined) {
            child = {}
            children.set(sequence[index]!, child)
        }
        node = child
    }
    node.v = value
}
