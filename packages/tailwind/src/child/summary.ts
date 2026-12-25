/**
 * Catalogue summaries (architecture §6): the knowledge-sized reply of `level2`, and of `level1` when asked. Every class's
 * key and properties come from model's knowledge (I6); modifier lists are interned across Level 1 and Level 2, so a
 * project summary indexes one list of lists, and so are property lists.
 */
import {
    type AdmissionSignature,
    AdmissionSignatures,
    authoringKeyName,
    type CatalogueClass,
    type CatalogueSummary,
    exampleCss,
    type KeyExample,
    keyClassGroups,
    leadGroup,
    type Knowledge,
    type RootNamespaceRecord,
    type StateRead,
    type SummaryClass,
    summaryClassProperties,
    type TailwindPackageRecord,
    type VariantRecord,
    type VariantTarget,
} from '@tailwind-x/model'
import { ModifierLists } from '../evidence/modifier_lists.ts'
import type { TwDesignSystem } from './design_system.ts'

/** Where a class's evidence and its modifier lists come from. */
export interface EvidenceSource {
    readonly classes: readonly CatalogueClass[]
    readonly modifierLists: readonly (readonly string[])[]
}

export interface SummaryInput {
    readonly tailwind: TailwindPackageRecord
    readonly digest: string
    readonly prefix: string | null
    readonly knowledge: Knowledge
    readonly designSystem: TwDesignSystem
    /**
     * A class's key, properties and target when they are known without its fact (`key: null`: no fact); `undefined`
     * derives the fact.
     */
    readonly knownOf?: (name: string) => KnownClass | undefined
    /** Searched in order for a class's modifier list: a project's Level 2 evidence first, then Level 1's. */
    readonly sources: readonly EvidenceSource[]
    readonly variants: readonly VariantRecord[]
    readonly namespaces: readonly RootNamespaceRecord[]
    readonly variantTargets: readonly VariantTarget[]
    /** `CatalogueSummary.base`; absent for Level 1. */
    readonly base?: string
    /** `CatalogueSummary.reads`; absent for Level 1. */
    readonly reads?: readonly StateRead[]
}

/** A class's key, its fact's properties and target, as a summary records them. */
export interface KnownClass {
    readonly key: string | null
    readonly properties: readonly string[]
    /** `ClassFact.target`: `''` for the element. */
    readonly target: string
    readonly admission: AdmissionSignature | null
}

export function summarize(input: SummaryInput): CatalogueSummary {
    const byName = new Map<
        string,
        { evidence: CatalogueClass; lists: EvidenceSource['modifierLists'] }
    >()
    for (const source of input.sources.toReversed())
        for (const evidence of source.classes)
            byName.set(evidence.name, {
                evidence,
                lists: source.modifierLists,
            })
    const rootsWithModifiers = new Set<string>()
    const lists = new ModifierLists()
    const propertyLists = new ModifierLists()
    const admissionSignatures = new AdmissionSignatures()
    const classes: SummaryClass[] = input.knowledge.candidates.map((name) => {
        const own = byName.get(name)
        const modifiers = own?.evidence.modifiers ?? null
        const known = input.knownOf?.(name)
        const fact =
            known === undefined ? input.knowledge.fact(name) : undefined
        const key =
            known === undefined
                ? fact === undefined
                    ? null
                    : authoringKeyName(fact.key)
                : known.key
        const properties = known?.properties ?? fact?.properties ?? []
        const target = known?.target ?? fact?.target ?? ''
        const admission =
            known === undefined
                ? fact === undefined
                    ? null
                    : admissionSignatures.internFact(fact)
                : known.admission === null
                  ? null
                  : admissionSignatures.intern(known.admission)
        const candidate = own?.evidence.candidate
        if (
            modifiers !== null &&
            key !== null &&
            candidate?.kind === 'functional'
        )
            rootsWithModifiers.add(candidate.root)
        return {
            name,
            key,
            ...(admission === null ? {} : { admission }),
            modifiers:
                modifiers === null ? null : lists.intern(own!.lists[modifiers]),
            ...(keyAlone(key, properties)
                ? {}
                : { properties: propertyLists.intern(properties)! }),
            ...(candidate?.kind === 'static' ? { static: true as const } : {}),
            ...(target === '' ? {} : { target }),
        }
    })
    const examples: KeyExample[] = []
    for (const [key, groups] of keyClassGroups({
        classes,
        namespaces: input.namespaces,
        prefix: input.prefix,
        propertyLists: propertyLists.lists,
    })) {
        const name = (leadGroup(groups) ?? groups[0]!).classes[0]!
        const evidence = byName.get(name)?.evidence
        examples.push({
            key,
            name,
            ...(evidence === undefined
                ? { declarations: [] }
                : exampleCss(evidence)),
        })
    }
    // Numeric-only roots may have modifier completions but no class to carry them.
    const rootModifiers = input.namespaces.flatMap(({ root }) => {
        if (rootsWithModifiers.has(root)) return []
        const modifier = completedModifier(input.designSystem, root)
        return modifier === undefined ? [] : [[root, modifier] as const]
    })
    return {
        tailwind: input.tailwind,
        digest: input.digest,
        prefix: input.prefix,
        classes,
        modifierLists: lists.lists,
        admissionSignatures: admissionSignatures.entries,
        propertyLists: propertyLists.lists,
        examples,
        variants: [...input.variants],
        namespaces: [...input.namespaces],
        variantTargets: [...input.variantTargets],
        ...(input.base === undefined ? {} : { base: input.base }),
        ...(input.reads === undefined ? {} : { reads: [...input.reads] }),
        ...(rootModifiers.length === 0 ? {} : { rootModifiers }),
    }
}

/** Whether a class's properties are what a summary leaves unsaid (`summaryClassProperties`). */
function keyAlone(key: string | null, properties: readonly string[]): boolean {
    return key === null || key === 'utilities'
        ? properties.length === 0
        : properties.length === 1 && properties[0] === key
}

/** Each class of a summary by name, as `SummaryInput.knownOf` takes it: what Level 2 keeps of Level 1 (the stable-key rule). */
export function knownClasses(
    summary: CatalogueSummary
): ReadonlyMap<string, KnownClass> {
    return new Map(
        summary.classes.map((entry) => [
            entry.name,
            {
                key: entry.key,
                properties: summaryClassProperties(summary, entry),
                target: entry.target ?? '',
                admission:
                    entry.admission === undefined
                        ? null
                        : (summary.admissionSignatures[entry.admission] ??
                          null),
            },
        ])
    )
}

/** The first modifier Tailwind completes for `root`; none when its completions throw (a plugin's own list). */
function completedModifier(
    designSystem: TwDesignSystem,
    root: string
): string | undefined {
    try {
        return designSystem.utilities
            .getCompletions(root)
            .flatMap((group) => group.modifiers)[0]
    } catch {
        return undefined
    }
}
