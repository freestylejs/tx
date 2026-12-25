import { compareUtf8 } from '@tailwind-x/model'
import type { MergeAssignment } from '@tailwind-x/runtime/merge'

/**
 * The classes one module's residual carries: every handle it writes as a literal, folded or
 * passed to the runtime, in a use site, a recipe, a contract style or a module-scope style. A precompiled module's CSS
 * and a linked shard are built from them, so a module that folds another module's style ships what it applies.
 */
export class AppliedClasses {
    readonly #classes = new Set<string>()

    /** The bundles of one handle the module writes. */
    note(bundles: readonly MergeAssignment[]): void {
        for (const [, values] of bundles)
            for (const value of values) this.#classes.add(value[0])
    }

    /** Every class, UTF-8 order. */
    classes(): string[] {
        return [...this.#classes].sort(compareUtf8)
    }
}
