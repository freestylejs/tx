import {
    EntryCompiler,
    type EntryProgram,
    materializedCandidates,
    type ThemeFamilyView,
    themeScope,
    variableNamespace,
    writtenCandidates,
} from '@tailwind-x/compiler'
import type { ThemeProjection, TxDiagnostic } from '@tailwind-x/model'
import type { FactTable } from '../knowledge/fact_table.ts'
import type { EntryPackageUse } from '../packages/entry_packages.ts'
import type { ArbitraryForms } from './arbitrary_forms.ts'
import type { Analyzed } from './entry_analysis.ts'
import type { EntrySpec } from './entry_revision.ts'
import { round, type StageClock } from './stage_clock.ts'
import type { Knowledge, LoadedState } from './state_loader.ts'

/** Everything before the compile: the settled state, its knowledge, the analysis and the theme projection. */
export interface Prepared {
    readonly loaded: LoadedState
    readonly knowledge: Knowledge
    readonly analyzed: Analyzed
    readonly packages: EntryPackageUse
    readonly projection: ThemeProjection
    /** Every Theme Family with its values (`tx inspect-theme`). */
    readonly themes: readonly ThemeFamilyView[]
    readonly themeDiagnostics: readonly TxDiagnostic[]
    readonly packageName: string | null
}

/** The project root, and what answers a compile's questions about classes. */
export interface CompileSources {
    readonly root: string
    readonly facts: FactTable
    readonly arbitrary: ArbitraryForms
}

/** Compiles a prepared entry, once the fact table holds every fact the compile reads; notes what it asked the host. */
export async function compileEntry(
    spec: EntrySpec,
    prepared: Prepared,
    { root, facts, arbitrary }: CompileSources,
    clock: StageClock
): Promise<EntryProgram> {
    const id = spec.id
    const { knowledge, analyzed, projection } = prepared
    const { modules } = analyzed
    const input = {
        modules,
        links: analyzed.links,
        state: knowledge.view,
        facts,
        namespace: variableNamespace(prepared.packageName, id),
        theme: projection,
        scope: themeScope(prepared.packageName, id),
        root,
        packages: prepared.packages.contracts,
        packageTokens: prepared.packages.themes,
        foreign: analyzed.ownership,
    }
    // Round 1: every written class and the variables' root probes; round 2: what each variable reference
    // materializes, which needs round 1's probes (architecture §3.2).
    const digest = knowledge.summary.digest
    const written = writtenCandidates(input)
    const first = await facts.ensure(
        digest,
        [...written.candidates, ...prepared.packages.candidates],
        written.bundles
    )
    const materialized = materializedCandidates(input)
    const second = await facts.ensure(
        digest,
        materialized.candidates,
        materialized.bundles
    )
    const factsAsked = first.asked + second.asked
    clock.note('facts asked', factsAsked)
    if (factsAsked > 0)
        clock.note('facts host ms', round(first.computeMs + second.computeMs))
    const policy = {
        ...(spec.disableArbitraryLiteral === true
            ? {
                  arbitrary: await arbitrary.of(digest, written.candidates),
              }
            : {}),
        ...(spec.dynamicValues === undefined
            ? {}
            : { dynamicValues: spec.dynamicValues }),
    }
    return new EntryCompiler({
        entry: id,
        ...input,
        ...policy,
    }).compile()
}
