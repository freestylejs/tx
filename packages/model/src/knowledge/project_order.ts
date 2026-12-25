/**
 * The stylesheet order of a project state without sorting its whole catalogue
 * (architecture §4.3). Tailwind sorts a class by its own compiled rule alone, so a
 * Level 1 class the project does not recompile keeps its place; the classes
 * it recompiles are inserted among them with the project's own comparator.
 * Ranks are spaced by `ORDER_SCALE`, so an insertion never moves a Level 1
 * class.
 */

/** The spacing between consecutive Level 1 ranks in a project's order. */
export const ORDER_SCALE = 1n << 32n

/** A Level 1 rank on a project's scale. */
export function levelOneRank(rank: bigint): bigint {
    return (rank + 1n) * ORDER_SCALE
}

/** Negative when `left` sorts before `right` in the project's stylesheet. */
export type ClassComparator = (left: string, right: string) => number

/** A Level 1 class that keeps its place, with its Level 1 rank. */
export interface RankedClass {
    readonly name: string
    readonly rank: bigint
}

/**
 * The project ranks of `inserted` (sorted in the project's own order) among
 * `kept` (in Level 1 order). Galloping search from the previous insertion
 * point keeps the comparisons at O(m log(n / m)) for m insertions among n
 * classes.
 */
export function insertIntoOrder(
    kept: readonly RankedClass[],
    inserted: readonly string[],
    compare: ClassComparator
): Map<string, bigint> {
    const ranks = new Map<string, bigint>()
    let from = 0
    let gap = -1
    let inGap = 0n
    for (const name of inserted) {
        const index = gallop(kept, from, (other) => compare(name, other) > 0)
        if (index !== gap) {
            gap = index
            inGap = 0n
        }
        inGap += 1n
        const base = index === 0 ? 0n : levelOneRank(kept[index - 1]!.rank)
        ranks.set(name, base + inGap)
        from = index
    }
    return ranks
}

/**
 * The first index at or after `from` whose class does not sort before the
 * inserted one (`after(name)` is true while it does).
 */
function gallop(
    kept: readonly RankedClass[],
    from: number,
    after: (name: string) => boolean
): number {
    let low = from
    let step = 1
    while (low + step - 1 < kept.length && after(kept[low + step - 1]!.name)) {
        low += step
        step *= 2
    }
    let high = Math.min(kept.length, low + step - 1)
    while (low < high) {
        const middle = (low + high) >>> 1
        if (after(kept[middle]!.name)) low = middle + 1
        else high = middle
    }
    return low
}
