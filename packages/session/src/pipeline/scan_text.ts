/**
 * What Tailwind's scan reads of a module in an entry's run (styling guide "Raw classes"): the module's text with every
 * style expression the entry's compile owns blanked (`FileProgram.owned`: each `tx.*` call, and each
 * `contract.style()` call whose receiver is a Style Contract), so a class TX compiles is never read again as a raw
 * class. The frontend's own projection blanks only the `tx.*` calls: which receivers are contracts is known only once
 * the entry's modules are linked. Every scan of a compiled module (the build, `tx explain`, `tx package`) reads this.
 */
import {
    type ModuleAnalysis,
    Projection,
    type Range,
    SourceText,
} from '@tailwind-x/frontend'

export function scanText(
    analysis: ModuleAnalysis,
    text: string | undefined,
    owned: readonly Range[] | undefined
): string {
    if (
        text === undefined ||
        owned === undefined ||
        same(owned, analysis.owned)
    )
        return analysis.projection
    return Projection.of(
        new SourceText(text),
        owned.map(([start, end]) => ({ start, end }))
    ).text
}

const same = (left: readonly Range[], right: readonly Range[]): boolean =>
    left === right ||
    (left.length === right.length &&
        left.every(
            (range, index) =>
                range[0] === right[index]![0] && range[1] === right[index]![1]
        ))
