/**
 * Used classes of candidates as written (architecture §10.2), inside the user-code host. Tailwind parses the candidate; the
 * base utility's fact, flags and key come from model's knowledge alone (I6): a catalogue class's own, otherwise
 * `deriveUsed` over the base's evidence compiled in the knowledge's state, certified at the rank Tailwind gives it
 * among its certification bounds.
 */
import {
    type CatalogueClass,
    type CertificationBounds,
    certificationKey,
    classDeclarations,
    type ClassFact,
    type CommittedRuleSheet,
    effectiveImportance,
    type FactAnswer,
    flagsFromOrder,
    isGroupPeerMarker,
    type Knowledge,
    type NearestClass,
    ownValue,
    propertyCells,
    rankUnsafeFlag,
    segment,
    type UsedClass,
} from '@tailwind-x/model'
import { CatalogueCompiler, emitsCss } from '../evidence/catalogue.ts'
import { PrintedSheet } from '../evidence/candidate_rules.ts'
import { collectSelectorClasses } from '../evidence/css_slice.ts'
import type { TwAstNode, TwDesignSystem } from './design_system.ts'
import { isFiniteSpelling } from './finite_spelling.ts'
import { NearestClasses } from './nearest_classes.ts'

/** `candidate`'s variants and its utility: its top-level `:`-separated segments, as Tailwind reads them. */
export function segmentsOf(candidate: string): string[] {
    return segment(candidate, ':')
}

/** The utility without its important mark, which Tailwind takes on either side (`!p-4`, `p-4!`). */
function withoutImportant(utility: string): string {
    if (utility.startsWith('!')) return utility.slice(1)
    if (utility.endsWith('!')) return utility.slice(0, -1)
    return utility
}

const failed = (
    reason: string,
    unavailable = false,
    nearest: readonly NearestClass[] = []
): FactAnswer => ({ ok: false, reason, unavailable, nearest })

interface CandidatePlacement {
    readonly emits: boolean
    readonly target: string | null
    readonly important: boolean | null
}

interface CandidateRuleSource {
    queryRules(
        candidates: readonly string[],
        committed: readonly string[],
        committedCss?: string,
        committedClasses?: ReadonlySet<string> | null
    ): Promise<Readonly<Record<string, string | null>>>
}

/** Successful answers await the common stylesheet ordering for their derived bases. */
type PendingAnswer =
    | Exclude<FactAnswer, { ok: true }>
    | (Omit<Extract<FactAnswer, { ok: true }>, 'used'> & {
          readonly used: Omit<UsedClass, 'flags'> & {
              readonly flags: number | undefined
          }
      })

export class FactResolver {
    readonly #ds: TwDesignSystem
    readonly #ruleSource: CandidateRuleSource
    readonly #knowledge: Knowledge
    readonly #compiler: CatalogueCompiler
    readonly #nearest: NearestClasses
    /** Emitted placement and priority of the candidates actually requested, scoped to this state. */
    readonly #placements = new Map<string, CandidatePlacement>()
    /** Facts and flags of bases outside the catalogue; `null` when the base emits no CSS. */
    readonly #derived = new Map<
        string,
        { readonly fact: ClassFact; flags?: number } | null
    >()
    /** Whether Tailwind's evidence says a requested candidate emits CSS. */
    readonly #ruleEmits = new Map<string, boolean>()
    /** The latest committed sheet a `rules` request named, indexed once. */
    #committed: PrintedSheet | null = null
    /** Selector class tokens of the latest committed stylesheet text, scanned once per committed CSS. */
    #committedClasses: {
        readonly css: string
        readonly classes: ReadonlySet<string> | null
    } | null = null
    /** `ds`, `knowledge`, and the rule source describe the same committed entry state. */
    constructor(
        ds: TwDesignSystem,
        knowledge: Knowledge,
        ruleSource: CandidateRuleSource
    ) {
        this.#ds = ds
        this.#ruleSource = ruleSource
        this.#knowledge = knowledge
        this.#compiler = new CatalogueCompiler(this.#ds, {
            classList: [],
            captureThemeReads: false,
        })
        this.#nearest = new NearestClasses(knowledge, {
            fact: (base) =>
                this.#knowledge.fact(base) ?? this.#derive(base)?.fact ?? null,
            emits: (candidate) => this.#placed(candidate).emits,
        })
    }

    /** Full Tailwind rules without committing query candidates to the retained compiler. */
    async rules(
        candidates: readonly string[],
        committed?: CommittedRuleSheet
    ): Promise<Readonly<Record<string, string | null>>> {
        const distinct = [...new Set(candidates)]
        const emitting: string[] = []
        for (const candidate of distinct) {
            if (this.#candidateEmits(candidate)) emitting.push(candidate)
        }
        // The committed build's input decides which sheet supplies a rule: a scanned candidate is sliced from the
        // committed sheet, any other from this call's query sheet, which prints that same input (inline sources
        // included) with the call's other candidates.
        const used = new Set(committed?.candidates)
        const usedEmitting: string[] = []
        const unusedEmitting: string[] = []
        for (const candidate of emitting) {
            if (used.has(candidate)) usedEmitting.push(candidate)
            else unusedEmitting.push(candidate)
        }
        const printed =
            committed === undefined || usedEmitting.length === 0
                ? {}
                : this.#committedSheet(committed.css).rules(usedEmitting)
        const committedClasses =
            committed === undefined
                ? undefined
                : this.#committedSelectorClasses(committed.css)
        const queried = await this.#ruleSource.queryRules(
            unusedEmitting,
            committed?.candidates ?? [],
            committed?.css,
            committedClasses
        )
        return Object.freeze(
            Object.fromEntries(
                distinct.map(
                    (candidate) =>
                        [
                            candidate,
                            ownValue(printed, candidate) ??
                                ownValue(queried, candidate) ??
                                null,
                        ] as const
                )
            )
        )
    }

    #committedSelectorClasses(css: string): ReadonlySet<string> | null {
        if (this.#committedClasses?.css === css)
            return this.#committedClasses.classes
        const classes = css.length === 0 ? null : collectSelectorClasses(css)
        this.#committedClasses = { css, classes }
        return classes
    }

    /** Whether Tailwind's compile evidence says `candidate` emits at least one declaration. */
    #candidateEmits(candidate: string): boolean {
        const cached = this.#ruleEmits.get(candidate)
        if (cached !== undefined) return cached
        const known = this.#knowledge.fact(candidate)
        if (
            known !== undefined &&
            !(known.key.kind === 'utilities' && known.key.reason === 'marker')
        ) {
            this.#ruleEmits.set(candidate, true)
            return true
        }
        const emits = candidateEmitsAst(this.#ds, candidate)
        this.#ruleEmits.set(candidate, emits)
        return emits
    }

    #committedSheet(css: string): PrintedSheet {
        if (this.#committed?.css !== css)
            this.#committed = new PrintedSheet(css)
        return this.#committed
    }

    /**
     * One answer per distinct candidate, keyed by the candidate as written. With `suggest`, a class that emits no CSS
     * comes with its nearest classes.
     */
    answers(
        candidates: readonly string[],
        suggest: boolean
    ): Record<string, FactAnswer> {
        const entries = [...new Set(candidates)].map(
            (candidate) =>
                [candidate, this.#answer(candidate, suggest)] as const
        )
        this.#certify(entries.map(([, answer]) => answer))
        return Object.fromEntries(
            entries.map(([candidate, answer]): [string, FactAnswer] => [
                candidate,
                answer.ok
                    ? {
                          ...answer,
                          used: {
                              ...answer.used,
                              flags:
                                  answer.used.flags ??
                                  this.#derived.get(answer.used.base)?.flags ??
                                  0,
                          },
                      }
                    : answer,
            ])
        )
    }

    /**
     * Each bundle's classes in the installed Tailwind's stylesheet order (keys-and-merging §4.7): one `getClassOrder`
     * per bundle, so positions compare within it. `null` for a class Tailwind gives no order.
     */
    orders(bundles: readonly (readonly string[])[]): (string | null)[][] {
        return bundles.map((bundle) => {
            const positions = new Map(this.#ds.getClassOrder([...bundle]))
            return bundle.map((candidate) => {
                const position = positions.get(candidate)
                return position === undefined || position === null
                    ? null
                    : String(position)
            })
        })
    }

    #answer(candidate: string, suggest: boolean): PendingAnswer {
        // With a theme prefix, Tailwind's spelling puts it first (`tw:md:p-4`), and a class's own name carries it
        // (`tw:p-4`): the variants are the segments between.
        const prefix = this.#ds.theme.prefix || null
        const segments = segmentsOf(candidate)
        if (prefix !== null && (segments.length < 2 || segments[0] !== prefix))
            return failed(
                `"${candidate}" lacks the theme prefix: Tailwind reads "${prefix}:${candidate}"`
            )
        const variants = segments.slice(prefix === null ? 0 : 1, -1)
        const utility = withoutImportant(segments.at(-1)!)
        const base = prefix === null ? utility : `${prefix}:${utility}`
        if (isGroupPeerMarker(utility))
            return this.#marker(candidate, variants, base)
        const parsed = [...this.#ds.parseCandidate(candidate)]
        if (parsed.length === 0)
            return failed(this.#whyUnparsed(variants, base, utility))
        const first = parsed[0]!
        if (first.variants.length !== variants.length || utility.length === 0)
            return failed(
                `Tailwind reads "${candidate}" with ${first.variants.length} variants, not as written`
            )
        const used = this.#used(base)
        if (used === null)
            return failed(
                `"${base}" emits no CSS in this stylesheet`,
                true,
                suggest
                    ? this.#nearest.of(candidate, first.root ?? null, prefix)
                    : []
            )
        const placed = candidate === base ? null : this.#placed(candidate)
        if (placed !== null && !placed.emits)
            return failed(
                `"${candidate}" emits no CSS in this stylesheet`,
                true
            )
        return {
            ok: true,
            used: {
                candidate,
                variants,
                base,
                important:
                    placed === null ? used.fact.important : placed.important,
                fact: used.fact,
                flags: used.flags,
                variantTarget:
                    placed === null || used.fact.target !== ''
                        ? null
                        : placed.target,
            },
            unlisted:
                this.#knowledge.fact(base) === undefined &&
                isFiniteSpelling(parsed),
        }
    }

    /**
     * A `group`/`peer` marker (keys-and-merging §3.1 step 1): Tailwind parses no utility for it, since it emits no CSS
     * and only names an element for other classes' variants. Its fact comes from the knowledge like any other (key
     * `utilities`, reason `marker`); its variants must be Tailwind's, and the compiler refuses them (TX1205).
     */
    #marker(
        candidate: string,
        variants: readonly string[],
        base: string
    ): FactAnswer {
        for (const variant of variants)
            if (this.#ds.parseVariant(variant) === null)
                return failed(`"${variant}" is not a Tailwind variant`)
        const fact = this.#knowledge.deriveUsed({
            name: base,
            modifiers: null,
            order: null,
            candidate: null,
            entries: [],
            properties: [],
            themeKeys: [],
            themeNamespaces: [],
        })
        return {
            ok: true,
            used: {
                candidate,
                variants,
                base,
                important: fact.important,
                fact,
                flags: 0,
                variantTarget: null,
            },
            unlisted: false,
        }
    }

    /**
     * What Tailwind's own compile of the whole candidate, with its variants, writes: whether it writes a rule (a variant
     * can parse and write none, `group-not-hover`), and where its CSS lands: the first declaration placed on another
     * element, or `null` when every declaration stays on the element.
     */
    #placed(candidate: string): CandidatePlacement {
        const known = this.#placements.get(candidate)
        if (known !== undefined) return known
        const [evidence] = this.#compiler.compile([candidate])
        const placement =
            evidence === undefined || !emitsCss(evidence)
                ? { emits: false, target: null, important: null }
                : this.#placement(evidence)
        this.#placements.set(candidate, placement)
        return placement
    }

    #placement(evidence: CatalogueClass): CandidatePlacement {
        const declarations = classDeclarations(evidence)
        return {
            emits: true,
            target:
                declarations.find((declaration) => declaration.foreign)
                    ?.target ?? null,
            important: effectiveImportance(declarations),
        }
    }

    /** A base's fact and flags: a catalogue class's own, else derived; `null` when the base emits no CSS. */
    #used(
        base: string
    ): { readonly fact: ClassFact; readonly flags?: number } | null {
        const own = this.#knowledge.fact(base)
        if (own !== undefined)
            return { fact: own, flags: this.#knowledge.flags(base) }
        return this.#derive(base)
    }

    #whyUnparsed(
        variants: readonly string[],
        base: string,
        utility: string
    ): string {
        for (const variant of variants)
            if (this.#ds.parseVariant(variant) === null)
                return `"${variant}" is not a Tailwind variant`
        if ([...this.#ds.parseCandidate(base)].length === 0)
            return `"${utility}" is not a Tailwind utility`
        return 'Tailwind does not parse it'
    }

    #derive(base: string): { readonly fact: ClassFact; flags?: number } | null {
        const known = this.#derived.get(base)
        if (known !== undefined) return known
        const [evidence] = this.#compiler.compile([base])
        let derived: { fact: ClassFact; flags?: number } | null = null
        if (evidence !== undefined && emitsCss(evidence)) {
            // The parsed modifier is stripped by the model. The lookup strictly
            // shortens the candidate and only compiles on a catalogue miss.
            const fact = this.#knowledge.deriveUsed(
                evidence,
                (candidate) => this.#derive(candidate)?.fact
            )
            derived = { fact }
        }
        this.#derived.set(base, derived)
        return derived
    }

    /** Every comparison uses the same Tailwind ordering; order each requested base and bound once. */
    #certify(answers: readonly PendingAnswer[]): void {
        const pending = new Map<string, CertificationBounds>()
        const names = new Set<string>()
        for (const answer of answers) {
            if (!answer.ok || answer.used.flags !== undefined) continue
            const { base, fact } = answer.used
            if (pending.has(base)) continue
            const derived = this.#derived.get(base)
            if (derived === undefined || derived === null) continue
            if (derived.flags !== undefined) continue
            // A footprint the rank-scope proof rejects is flagged without asking for an order.
            const unsafe = rankUnsafeFlag(fact)
            if (unsafe !== 0) {
                derived.flags = unsafe
                continue
            }
            const bounds = this.#knowledge.certification.bounds(
                certificationKey(fact),
                propertyCells(fact)
            )
            pending.set(base, bounds)
            names.add(base)
            for (const bound of [bounds.widerLast, bounds.narrowerFirst])
                if (bound !== null) names.add(bound)
        }
        if (pending.size === 0) return
        const ranks = new Map(this.#ds.getClassOrder([...names]))
        const rankOf = (name: string) => ranks.get(name) ?? null
        for (const [base, bounds] of pending) {
            const derived = this.#derived.get(base)
            if (derived === undefined || derived === null) continue
            const rank = rankOf(base)
            derived.flags =
                rank === null ? 0 : flagsFromOrder(rank, bounds, rankOf)
        }
    }
}

/** Whether Tailwind's AST for `candidate` contains an emitting declaration (matching `flattenClassAst` + `emitsCss`). */
function candidateEmitsAst(ds: TwDesignSystem, candidate: string): boolean {
    for (const parsed of ds.parseCandidate(candidate)) {
        const compiled = ds.compileAstNodes(parsed)
        for (const entry of compiled)
            if (hasEmittingDeclaration(entry.node)) return true
    }
    return false
}

function hasEmittingDeclaration(node: TwAstNode): boolean {
    if (node.kind === 'declaration')
        return (
            node.property !== '--tw-sort' &&
            node.value !== undefined &&
            node.value !== null
        )
    if (
        node.kind === 'rule' ||
        node.kind === 'context' ||
        (node.kind === 'at-rule' && node.name !== '@property')
    ) {
        const children = node.nodes
        if (children === undefined) return false
        for (const child of children)
            if (hasEmittingDeclaration(child)) return true
    }
    return false
}
