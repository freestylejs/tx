/**
 * How the child derives knowledge from a loaded Tailwind state (architecture §4.3): Level 1 from the package alone, Level 2
 * from a project's state over it. `HostService` owns the states and decides when either is derived and how long it is kept.
 */
import type {
    CatalogueSummary,
    ReadSet,
    RootNamespaceRecord,
    TailwindPackageRecord,
    ThemeEntryRecord,
    ThemeSurface,
    VariantRecord,
} from '@tailwind-x/model'
import {
    keyRoots,
    LevelOneKnowledge,
    ProjectKnowledge,
    themeSurface,
    userStateReads,
} from '@tailwind-x/model'
import { digestRecord } from '../evidence/digest.ts'
import { extractEvidence } from '../evidence/extract.ts'
import { variantRecords } from '../evidence/variant_reads.ts'
import { FactResolver } from './facts.ts'
import { type LevelOneContext, levelOneContext } from './level_one_context.ts'
import type { LevelTwoDerivation } from './level_two_memo.ts'
import type { TailwindState } from './state.ts'
import { summarize } from './summary.ts'
import { variantTargetsOf } from './variant_targets.ts'

/** The Level 1 state to derive from, and the root, prefix and store key it was asked for. */
export interface LevelOneInput {
    readonly root: string
    readonly prefix: string | null
    readonly key: string | null
    readonly state: TailwindState
    readonly tailwind: TailwindPackageRecord
}

/**
 * Level 1 derived in this child. Its evidence is a pure function of its store key (architecture §4.3), so the key's digest
 * names it; a request without a key (a test, a tool) digests the evidence instead.
 */
export async function deriveLevelOne({
    root,
    prefix,
    key,
    state,
    tailwind,
}: LevelOneInput): Promise<LevelOneContext> {
    const evidence = extractEvidence(
        await state.pristineDesignSystem(),
        tailwind,
        key === null ? {} : { digest: key }
    ).evidence
    const knowledge = new LevelOneKnowledge(evidence)
    const ds = state.designSystem
    const summary = summarize({
        tailwind,
        digest: evidence.digest,
        prefix: evidence.prefix,
        knowledge,
        designSystem: ds,
        sources: [
            {
                classes: evidence.catalogue,
                modifierLists: evidence.modifierLists,
            },
        ],
        variants: evidence.variants,
        namespaces: evidence.namespaces,
        variantTargets: variantTargetsOf(ds, evidence.variants),
    })
    const context = levelOneContext(
        {
            root,
            packageDir: state.packageDir,
            version: state.version,
            prefix,
        },
        { evidence, summary, surface: surfaceOf(evidence, summary) },
        knowledge
    )
    context.facts = new FactResolver(ds, knowledge, state)
    return context
}

/** The project state to derive from, and the Level 1 it is derived over. */
export interface LevelTwoInput {
    readonly state: TailwindState
    readonly levelOne: LevelOneContext
    readonly tailwind: TailwindPackageRecord
    /** The state's own reads when asked: a derivation can add to them. */
    readonly stateReads: () => ReadSet
    /** Hears the resolver of the new knowledge as soon as there is one, before the summary. */
    readonly answering: (facts: FactResolver) => void
}

/** Derives Level 2 of `state`, its summary and theme surface; the host answers facts under it from here on. */
export async function deriveLevelTwo({
    state,
    levelOne,
    tailwind,
    stateReads,
    answering,
}: LevelTwoInput): Promise<LevelTwoDerivation> {
    const pristine = await state.pristineDesignSystem()
    const { evidence, prediction } = levelOne.extractor.extract(
        pristine,
        tailwind
    )
    // Before anything compiles a variant in this design system (`variant_reads.ts`).
    const variants = variantRecords(pristine)
    const knowledge = new ProjectKnowledge(levelOne.knowledge, evidence)
    const ds = state.designSystem
    const facts = new FactResolver(ds, knowledge, state)
    answering(facts)
    const variantTargets = variantTargetsOf(ds, variants)
    const base = digestRecord({
        levelOne: levelOne.evidence.digest,
        levelTwo: evidence,
        variants,
        variantTargets,
    })
    const reads = userStateReads(stateReads())
    const summary = summarize({
        tailwind,
        // The project's stylesheets, plugins and configs by content: a utility no class lists
        // (`@utility pad-* { padding: --value(integer) }`) changes its forms' keys without changing the evidence.
        digest: digestRecord({ base, state: reads }),
        base,
        reads,
        prefix: ds.theme.prefix ?? null,
        knowledge,
        designSystem: ds,
        // Unchanged classes keep their saved admission signature; project writes can change admission.
        knownOf: (name) =>
            knowledge.hasProjectFact(name)
                ? undefined
                : levelOne.classes.get(name),
        sources: [
            {
                classes: evidence.classes,
                modifierLists: evidence.modifierLists,
            },
            {
                classes: levelOne.evidence.catalogue,
                modifierLists: levelOne.evidence.modifierLists,
            },
        ],
        variants,
        namespaces: evidence.namespaces,
        variantTargets,
    })
    return {
        knowledge,
        evidence,
        declared: prediction.declared,
        summary,
        surface: {
            ...surfaceOf(
                {
                    prefix: summary.prefix,
                    namespaces: evidence.namespaces,
                    variants,
                    theme: evidence.theme,
                },
                summary
            ),
            // Native names remain the consumer's installed defaults, not the composed public slots.
            defaults: levelOne.surface.defaults,
            defaultValues: levelOne.surface.defaultValues,
        },
    }
}

function surfaceOf(
    records: {
        readonly prefix: string | null
        readonly namespaces: readonly RootNamespaceRecord[]
        readonly variants: readonly VariantRecord[]
        readonly theme: readonly ThemeEntryRecord[]
    },
    summary: CatalogueSummary
): ThemeSurface {
    return themeSurface({
        prefix: records.prefix,
        namespaces: records.namespaces,
        variantNamespaces: records.variants.flatMap(
            (variant) => variant.themeNamespaces
        ),
        keyRoots: keyRoots(summary),
        classKeys: new Map(
            summary.classes.map((entry) => [entry.name, entry.key])
        ),
        theme: records.theme,
    })
}
