import type { TokenGroup } from '@tailwind-x/frontend'

/** What a source path names in a Token Contract's tree: a leaf, a group, or nothing (with the names at the miss). */
export type TreeLookup =
    | { readonly kind: 'leaf' }
    | { readonly kind: 'group' }
    | { readonly kind: 'none'; readonly names: readonly string[] }

/** Follows `path` (the namespace group first) through a `tx.defineTokens()` tree as written. */
export function tokenTreeAt(
    groups: TokenGroup | null,
    path: readonly string[]
): TreeLookup {
    let node: TokenGroup | null = groups
    for (const [index, segment] of path.entries()) {
        if (node === null) return { kind: 'none', names: [] }
        const entry = node.entries.find((item) => item.name.value === segment)
        if (entry === undefined)
            return {
                kind: 'none',
                names: node.entries.map((item) => item.name.value),
            }
        if (entry.value.kind === 'token')
            return index === path.length - 1
                ? { kind: 'leaf' }
                : { kind: 'none', names: [] }
        node = entry.value
    }
    return { kind: 'group' }
}
