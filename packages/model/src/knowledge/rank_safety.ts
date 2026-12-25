/**
 * The rank-scope proof for one emitted declaration set.
 *
 * `mergeFacts` records the proof while it already traverses the declarations.
 * Facts supplied from outside that boundary are checked once and memoized by
 * declaration-array identity.
 */
interface RankDeclaration {
    readonly target: string
    readonly condition: string
}

const RANK_SAFE = new WeakMap<readonly RankDeclaration[], boolean>()

export function rememberRankSafety(
    declarations: readonly RankDeclaration[],
    rankSafe: boolean
): void {
    RANK_SAFE.set(declarations, rankSafe)
}

export function rankSafeForDeclarations(
    declarations: readonly RankDeclaration[]
): boolean {
    const known = RANK_SAFE.get(declarations)
    if (known !== undefined) return known
    const rankSafe = declarations.every(
        (declaration) =>
            declaration.target === '' && declaration.condition === ''
    )
    RANK_SAFE.set(declarations, rankSafe)
    return rankSafe
}
