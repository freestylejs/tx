import { compareUtf8, hashObject } from '@tailwind-x/model'
import type { EntryRevision } from '../pipeline/entry_pipeline.ts'
import type {
    TxCandidateDelta,
    TxEntryOutputDelta,
    TxEntrySnapshot,
    TxFileId,
    TxHostEffects,
    TxOutputDelta,
    TxProjectSnapshot,
    TxTransition,
    TxWatchContext,
    TxWatchPlan,
} from './contracts.ts'
import { fileId } from './snapshot.ts'

/** One committed revision: its snapshot and the entry revisions it was built from. */
export interface Committed {
    readonly snapshot: TxProjectSnapshot
    readonly entries: ReadonlyMap<string, EntryRevision>
}

/**
 * The transition from one committed revision to the next: what changed per entry, and the host effects it
 * implies. Hosts take effects only from committed transitions (session reference A). A module re-enters the host's graph
 * when its residual changed, which covers a reader whose folded handle's producer changed.
 */
export function transition(
    previous: Committed | null,
    next: Committed
): TxTransition {
    if (previous?.snapshot.revision === next.snapshot.revision)
        return { kind: 'unchanged', snapshot: next.snapshot }
    const delta = outputDelta(previous, next)
    return {
        kind: 'committed',
        previousRevision: previous?.snapshot.revision ?? null,
        snapshot: next.snapshot,
        delta,
        effects: hostEffects(previous?.snapshot ?? null, next.snapshot, delta),
    }
}

function outputDelta(
    previous: Committed | null,
    next: Committed
): TxOutputDelta {
    const before = previous?.snapshot.entries ?? new Map()
    const entries = new Map<string, TxEntryOutputDelta>()
    for (const [id, snapshot] of next.snapshot.entries)
        entries.set(
            id,
            entryDelta(
                before.get(id) ?? null,
                previous?.entries.get(id) ?? null,
                snapshot,
                next.entries.get(id)!
            )
        )
    return {
        entries,
        addedEntries: [...next.snapshot.entries.keys()].filter(
            (id) => !before.has(id)
        ),
        removedEntries: [...before.keys()].filter(
            (id) => !next.snapshot.entries.has(id)
        ),
        projectGeneratedSetChanged:
            JSON.stringify(projectDigests(previous?.snapshot)) !==
            JSON.stringify(projectDigests(next.snapshot)),
    }
}

const projectDigests = (snapshot: TxProjectSnapshot | undefined) =>
    (snapshot?.projectGenerated ?? []).map((item) => [item.file, item.digest])

const generatedDigests = (snapshot: TxEntrySnapshot | null) =>
    JSON.stringify(snapshot?.generated.map((item) => item.digest) ?? null)

const inputFiles = (revision: EntryRevision | null) =>
    JSON.stringify([...(revision?.inputs ?? [])].sort(compareUtf8))

function entryDelta(
    before: TxEntrySnapshot | null,
    beforeRevision: EntryRevision | null,
    after: TxEntrySnapshot,
    afterRevision: EntryRevision
): TxEntryOutputDelta {
    return {
        inputGraphChanged:
            before === null ||
            hashObject(before.inputGraph) !== hashObject(after.inputGraph),
        resolvedStateChanged:
            before?.resolvedStateDigest !== after.resolvedStateDigest,
        candidates: candidateDelta(
            before?.artifacts.candidates ?? [],
            after.artifacts.candidates
        ),
        cssChanged: before?.artifacts.css !== after.artifacts.css,
        transformedModules: transformedModules(beforeRevision, afterRevision),
        linkSurfaceChanged: false,
        typeSurfaceChanged:
            generatedDigests(before) !== generatedDigests(after),
        dependenciesChanged:
            inputFiles(beforeRevision) !== inputFiles(afterRevision),
    }
}

function candidateDelta(
    before: readonly string[],
    after: readonly string[]
): TxCandidateDelta {
    const had = new Set(before)
    const has = new Set(after)
    const additions = after.filter((candidate) => !had.has(candidate))
    const removals = before.filter((candidate) => !has.has(candidate))
    return {
        kind:
            removals.length > 0
                ? 'reset-required'
                : additions.length > 0
                  ? 'additions-only'
                  : 'unchanged',
        additions,
        removals,
    }
}

/** Every module whose residual differs: its bytes or its program changed, or it joined or left the entry. */
function transformedModules(
    before: EntryRevision | null,
    after: EntryRevision
): TxFileId[] {
    const changed = new Set<string>()
    for (const [file, text] of after.texts)
        if (
            before?.texts.get(file) !== text ||
            program(before, file) !== program(after, file)
        )
            changed.add(file)
    for (const file of before?.texts.keys() ?? [])
        if (!after.texts.has(file)) changed.add(file)
    return [...changed].sort(compareUtf8).map(fileId)
}

function hostEffects(
    before: TxProjectSnapshot | null,
    after: TxProjectSnapshot,
    delta: TxOutputDelta
): TxHostEffects {
    const css: string[] = []
    const modules = new Set<TxFileId>()
    for (const [id, entry] of delta.entries) {
        if (entry.cssChanged) css.push(id)
        for (const file of entry.transformedModules) modules.add(file)
    }
    const empty: TxWatchPlan = { files: [], contexts: [] }
    return {
        replaceCssEntries: css,
        invalidateModules: [...modules].sort(compareUtf8),
        reloadRequired:
            before !== null &&
            (delta.addedEntries.length > 0 || delta.removedEntries.length > 0),
        watchAdded: planDifference(after.watchPlan, before?.watchPlan ?? empty),
        watchRemoved: before
            ? planDifference(before.watchPlan, after.watchPlan)
            : empty,
    }
}

const program = (revision: EntryRevision | null, file: string) =>
    JSON.stringify(revision?.program.files.get(file) ?? null)

const contextKey = (context: TxWatchContext) => JSON.stringify(context)

/** What `plan` watches that `other` does not. */
function planDifference(plan: TxWatchPlan, other: TxWatchPlan): TxWatchPlan {
    const files = new Set(other.files)
    const contexts = new Set(other.contexts.map(contextKey))
    return {
        files: plan.files.filter((file) => !files.has(file)),
        contexts: plan.contexts.filter(
            (context) => !contexts.has(contextKey(context))
        ),
    }
}
