import type { MergeAssignment } from './cells.ts'

/**
 * One assignment of a generated style (docs/reference/keys-and-merging.md §8;
 * architecture §12): `[key, classes, origin?]`. `key` is the
 * path-qualified merge key, `null` for markers and verbatim utilities, which
 * are only appended. Each class is `[candidate, cells, flags]`. Keys and cells
 * name what they denote, never an index into one entry's registry, so a
 * precompiled package's styles merge with the application's; `origin` names a
 * precompiled package's stylesheet.
 */
export type ResidualStyleBundle = MergeAssignment

/**
 * A generated style: its assignments, nothing else. Which entry a handle
 * belongs to and which Style Contracts it satisfies are decided by the
 * compiler and the public types; the runtime never needs them.
 */
export interface ResidualStyleHandle {
    readonly __txStyle: 1
    readonly bundles: readonly ResidualStyleBundle[]
}
