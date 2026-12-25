/**
 * Tailwind's own class order over a design system (`getClassOrder`): the stylesheet order certification reads
 * (keys-and-merging §4.3). `getClassOrder` compiles the classes it orders, so order classes only after their evidence
 * was compiled with its theme reads.
 */
import type { TwDesignSystem } from '../child/design_system.ts'

export class ClassOrder {
    readonly #ds: TwDesignSystem

    constructor(ds: TwDesignSystem) {
        this.#ds = ds
    }

    /** Each class's position among `names`, as Tailwind gives it; `null` for a class Tailwind does not order. */
    positions(names: readonly string[]): Map<string, bigint | null> {
        return new Map(this.#ds.getClassOrder(names))
    }

    /** `names` in Tailwind's order, from one `getClassOrder`; classes without an order are dropped. */
    sort(names: readonly string[]): string[] {
        return this.#ds
            .getClassOrder(names)
            .filter(
                (entry): entry is readonly [string, bigint] => entry[1] !== null
            )
            .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
            .map(([name]) => name)
    }

    /**
     * Negative when `a` sorts before `b`, positive after, `0` for the same class. A class Tailwind does not order sorts
     * after every ordered class.
     */
    compare(a: string, b: string): number {
        if (a === b) return 0
        const positions = this.positions([a, b])
        const left = positions.get(a) ?? null
        const right = positions.get(b) ?? null
        if (left === null || right === null)
            return left === right ? 0 : left === null ? 1 : -1
        return left < right ? -1 : left > right ? 1 : 0
    }
}
