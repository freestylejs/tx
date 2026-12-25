import {
    authoringKeyName,
    type CandidateFormAnswer,
    type CatalogueSummary,
    type FactAnswer,
    type HostResults,
    ownValue,
    ResidualCodec,
} from '@tailwind-x/model'
import type {
    TxCandidateClassification,
    TxCandidateFacts,
    TxCandidateKind,
    TxCandidateResults,
    TxCandidateRules,
    TxCandidateValidation,
    TxCatalogueAnswer,
    TxOmittedDeclaration,
} from '../api/contracts.ts'
import { variantTargetsOf } from '../knowledge/state_view.ts'

const NO_OMISSIONS: readonly TxOmittedDeclaration[] = Object.freeze([])
const MODIFIERS_CACHE = new WeakMap<
    CatalogueSummary,
    ReadonlyMap<string, readonly string[]>
>()
const CODEC_CACHE = new WeakMap<CatalogueSummary, ResidualCodec>()

/** Extracts one candidate-query kind's per-candidate results from a host `facts` reply. */
export function extractKindResult<K extends TxCandidateKind>(
    kind: K,
    summary: CatalogueSummary,
    candidates: readonly string[],
    result: HostResults['facts'],
    forms: Readonly<Record<string, CandidateFormAnswer>> | undefined
): TxCandidateResults[K][] {
    if (kind === 'order')
        return orderOf(
            candidates,
            result.orders[0] ?? []
        ) as TxCandidateResults[K][]
    if (kind === 'rules')
        return rulesOf(candidates, result.rules) as TxCandidateResults[K][]
    if (kind === 'validate')
        return candidates.map((candidate) =>
            validation(
                forms === undefined ? undefined : ownValue(forms, candidate),
                ownValue(result.answers, candidate)
            )
        ) as TxCandidateResults[K][]
    if (kind === 'facts') {
        const codec = codecOf(summary)
        return candidates.map((candidate) =>
            factsOf(ownValue(result.answers, candidate), codec)
        ) as TxCandidateResults[K][]
    }
    const modifiers = modifiersOf(summary)
    return candidates.map((candidate) =>
        classification(
            candidate,
            ownValue(result.answers, candidate),
            modifiers
        )
    ) as TxCandidateResults[K][]
}

export function orderOf(
    candidates: readonly string[],
    positions: readonly (string | null)[]
): (number | null)[] {
    return candidates.map((_, at) => {
        const position = positions[at]
        return position === undefined || position === null
            ? null
            : Number(position)
    })
}

export function rulesOf(
    candidates: readonly string[],
    rules: Readonly<Record<string, string | null>> | undefined
): (TxCandidateRules | null)[] {
    if (rules === undefined)
        throw new Error('Tailwind host omitted candidate rules')
    return candidates.map((candidate) => {
        const css = ownValue(rules, candidate)
        if (css === undefined)
            throw new Error(
                `Tailwind host omitted candidate rules for ${JSON.stringify(candidate)}`
            )
        return css === null ? null : Object.freeze({ candidate, css })
    })
}

/** The very same cells and flags the compiler writes into a residual class. */
export function factsOf(
    answer: FactAnswer | undefined,
    codec: ResidualCodec
): TxCandidateFacts | null {
    if (!answer?.ok) return null
    const { candidate, fact, variants, flags, important } = answer.used
    if (fact.key.kind === 'utilities' && fact.key.reason === 'marker')
        return null
    return Object.freeze({
        candidate,
        key: authoringKeyName(fact.key),
        cells: Object.freeze(codec.cells(fact, variants)),
        flags: codec.flags(flags, important),
    })
}

/** Typegen's catalogue membership, ordered by the same host query as candidate order. */
export async function catalogueOf(
    summary: CatalogueSummary,
    order: (classes: readonly string[]) => Promise<readonly (number | null)[]>
): Promise<Pick<TxCatalogueAnswer, 'classes' | 'variants'>> {
    const classes: string[] = []
    for (const entry of summary.classes)
        if (entry.key !== null) classes.push(entry.name)
    const positions = await order(classes)
    const ranked = classes.map((name, at) => ({
        name,
        position: positions[at] ?? null,
    }))
    // Unranked catalogue members (markers) have no CSS position. Keep them
    // after all ranked classes, in their original relative order.
    ranked.sort((a, b) => {
        if (a.position === null || b.position === null)
            return a.position === b.position ? 0 : a.position === null ? 1 : -1
        return a.position - b.position
    })
    return {
        classes: Object.freeze(ranked.map(({ name }) => name)),
        variants: Object.freeze(
            summary.variants
                .filter(({ kind }) => kind === 'static')
                .flatMap(({ segments }) => segments)
        ),
    }
}

/**
 * A candidate as Tailwind parses and prints it: valid when it parses to one printed form, and
 * `emits` when the state gives it CSS (the `facts` answer).
 */
function validation(
    form: CandidateFormAnswer | undefined,
    answer: FactAnswer | undefined
): TxCandidateValidation {
    if (form === undefined || !form.valid)
        return {
            valid: false,
            reason: form?.reason ?? 'Candidate did not parse',
        }
    return {
        valid: true,
        canonical: form.canonical,
        emits: answer?.ok === true,
        syntax: form.syntax,
    }
}

function codecOf(summary: CatalogueSummary): ResidualCodec {
    let codec = CODEC_CACHE.get(summary)
    if (codec === undefined) {
        codec = new ResidualCodec(variantTargetsOf(summary))
        CODEC_CACHE.set(summary, codec)
    }
    return codec
}

/** Each class's modifiers (`bg-red-500` → `0`, `5`, …, `100`), from the summary. */
function modifiersOf(
    summary: CatalogueSummary
): ReadonlyMap<string, readonly string[]> {
    const out = MODIFIERS_CACHE.get(summary)
    if (out !== undefined) return out
    const built = new Map<string, readonly string[]>()
    for (const entry of summary.classes)
        if (entry.modifiers !== null)
            built.set(entry.name, summary.modifierLists[entry.modifiers] ?? [])
    MODIFIERS_CACHE.set(summary, built)
    return built
}

function classification(
    candidate: string,
    answer: FactAnswer | undefined,
    modifiers: ReadonlyMap<string, readonly string[]>
): TxCandidateClassification {
    if (!answer?.ok)
        return {
            candidate,
            css: null,
            key: null,
            properties: [],
            modifiers: [],
            omitted: NO_OMISSIONS,
        }
    const { fact, base } = answer.used
    const cssText = fact.declarations
        .map(
            (declaration) =>
                `${cssName(declaration.property)}: ${declaration.value}${declaration.important ? ' !important' : ''};`
        )
        .join('\n')
    const css = cssText === '' ? null : cssText
    const omitted =
        css === null
            ? NO_OMISSIONS
            : Object.freeze(
                  fact.omitted.map((declaration) =>
                      Object.freeze({
                          property: cssName(declaration.property),
                          value: declaration.value,
                          important: declaration.important,
                          reason: declaration.reason,
                      })
                  )
              )
    return {
        candidate,
        css,
        key: fact.key.kind === 'key' ? fact.key.key : null,
        properties: [...fact.properties].sort(),
        modifiers: modifiers.get(base) ?? [],
        omitted,
    }
}

/** A CSS-in-JS name as CSS writes it (`backgroundColor` → `background-color`); a custom property stays. */
function cssName(property: string): string {
    if (property.startsWith('--')) return property
    return property.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)
}
