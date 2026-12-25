/**
 * Which variant segments one stylesheet has. A segment is live when Tailwind prints a rule for a neutral class under it.
 * Parsing a segment makes Tailwind order it with every segment it has parsed, on each candidate it compiles, so segments
 * are proposed on one design system and asked about on another, freshly loaded.
 */
import type { OracleDesignSystem, VariantKind } from './installed.ts'
import type { VariantSegment, VariantsAnswer } from './protocol.ts'

/** A value no stylesheet defines: a variant that takes it takes any word. */
export const UNDEFINED_WORD = 'qqz-undefined-word'

const NEUTRAL = '[color:red]'

interface Proposal {
    readonly segment: string
    readonly variant: string
    readonly kind: VariantKind
    readonly parsed: boolean
}

export class VariantProbe {
    readonly #load: () => Promise<OracleDesignSystem>

    constructor(load: () => Promise<OracleDesignSystem>) {
        this.#load = load
    }

    async answer(words: readonly string[]): Promise<VariantsAnswer> {
        const open = await this.#open()
        const proposals = this.#proposals(await this.#load(), words, open)
        const asked = await this.#load()
        const live = new Set(
            this.#live(
                asked,
                proposals
                    .filter((proposal) => proposal.parsed)
                    .map(({ segment }) => segment)
            )
        )
        return {
            open,
            segments: proposals.map((proposal): VariantSegment => ({
                ...proposal,
                live: live.has(proposal.segment),
            })),
        }
    }

    /** The functional variants that take a word nothing defines. */
    async #open(): Promise<string[]> {
        const system = await this.#load()
        const functional = [...system.variants.keys()].filter(
            (name) => system.variants.kind(name) === 'functional'
        )
        const live = new Set(
            this.#live(
                system,
                functional.map((name) => `${name}-${UNDEFINED_WORD}`)
            )
        )
        return functional.filter((name) =>
            live.has(`${name}-${UNDEFINED_WORD}`)
        )
    }

    #proposals(
        system: OracleDesignSystem,
        words: readonly string[],
        open: readonly string[]
    ): Proposal[] {
        const { variants } = system
        const names = [...variants.keys()]
        const statics = names.filter((name) => variants.kind(name) === 'static')
        const proposals = new Map<string, Proposal>()
        const propose = (
            segment: string,
            variant: string,
            keep: (segment: string) => boolean
        ) => {
            if (proposals.has(segment)) return
            const parsed = parses(system, segment)
            if (parsed && !keep(segment)) return
            proposals.set(segment, {
                segment,
                variant,
                kind: variants.kind(variant),
                parsed,
            })
        }
        for (const variant of names) {
            const kind = variants.kind(variant)
            if (kind === 'static') propose(variant, variant, () => true)
            else if (kind === 'compound')
                for (const inner of statics)
                    propose(`${variant}-${inner}`, variant, () => true)
            else if (kind === 'functional' && !open.includes(variant))
                for (const word of words)
                    for (const segment of variant.endsWith('@')
                        ? [variant + word, `${variant}-${word}`]
                        : [`${variant}-${word}`])
                        propose(segment, variant, (text) =>
                            applies(system, variant, text)
                        )
        }
        return [...proposals.values()]
    }

    #live(system: OracleDesignSystem, segments: readonly string[]): string[] {
        const prefix = system.theme.prefix ? `${system.theme.prefix}:` : ''
        const css = system.candidatesToCss(
            segments.map((segment) => `${prefix}${segment}:${NEUTRAL}`)
        )
        return segments.filter((_, at) => {
            const printed = css[at]
            return printed !== null && printed !== undefined && printed !== ''
        })
    }
}

function parses(system: OracleDesignSystem, segment: string): boolean {
    try {
        return system.parseVariant(segment) !== null
    } catch {
        return false
    }
}

/** A rule a variant can be applied to. */
export const neutralRule = (): Readonly<Record<string, unknown>> => ({
    kind: 'rule',
    selector: '&',
    nodes: [
        {
            kind: 'declaration',
            property: 'color',
            value: 'red',
            important: false,
        },
    ],
})

/** Whether the variant's own function takes the segment; when it cannot be asked, Tailwind is. */
function applies(
    system: OracleDesignSystem,
    variant: string,
    segment: string
): boolean {
    const apply = system.variants.get?.(variant)?.applyFn
    if (typeof apply !== 'function') return true
    try {
        return apply(neutralRule(), system.parseVariant(segment)) !== null
    } catch {
        return true
    }
}
