import type { ModuleDiagnostics } from './diagnostics.ts'
import type { ArbitraryLiterals } from './facts.ts'

/** A class string at its place: the candidate it makes at the variant path, as written, and its range. */
interface WrittenClass {
    readonly candidate: string
    readonly written: string
    readonly range: readonly [number, number]
}

/**
 * `strict.disableArbitraryLiteral` (configuration reference `strict`, TX1208): a class string whose property, value or
 * modifier the installed Tailwind parses in brackets is refused where it is written. The classification is Tailwind's
 * own parse (`ArbitraryLiterals`), never a pattern over the text; `tx.css.raw()` is the escape, and a variable's or a
 * token's class is never a literal.
 */
export class ArbitraryLiteralCheck {
    readonly #literals: ArbitraryLiterals

    constructor(literals: ArbitraryLiterals) {
        this.#literals = literals
    }

    /** Reports TX1208 for `literal` when Tailwind parses a part of it in brackets; `false` when it does not. */
    refuses(
        literal: WrittenClass,
        fields: {
            readonly styleName: string
            readonly key: string
            readonly variantPath: readonly string[]
        },
        diagnostics: ModuleDiagnostics
    ): boolean {
        const kinds = this.#literals.kinds(literal.candidate)
        if (kinds === undefined || kinds.length === 0) return false
        diagnostics.add(
            'TX1208',
            `"${literal.written}" is an arbitrary Tailwind literal (its ${kinds.join(', ')} in brackets), and strict.disableArbitraryLiteral is on.`,
            literal.range,
            {
                ...fields,
                candidate: literal.candidate,
                suggestedResolution:
                    'Use a design token or a utility of your Tailwind, or write the one-off as tx.css.raw("...").',
            }
        )
        return true
    }
}
