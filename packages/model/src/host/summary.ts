import {
    holdsReads,
    RootNamespaceRecordSchema,
    StateReadSchema,
    TailwindPackageSchema,
    VariantRecordSchema,
} from '../knowledge/evidence.ts'
import { AdmissionSignatureSchema } from '../knowledge/key_admission.ts'
import { defineRecord, field, type Infer } from '../records/define_record.ts'
import { compareUtf8 } from '../text/utf8.ts'

/**
 * What the session and typegen need of a state's knowledge (architecture §6): knowledge-sized, never the catalogue's
 * evidence. Built inside the user-code host from `LevelOneKnowledge` or `ProjectKnowledge`.
 */

/**
 * A static variant whose CSS styles another element (keys-and-merging §4.2): `<variant>:block` puts every declaration
 * under `selector`, written exactly as a class fact's `target` writes it, so a fact targeting it shares the variant's
 * path. One variant per selector, the first in UTF-8 order.
 */
export const VariantTargetSchema = field.object({
    selector: field.string(),
    variant: field.string(),
})
export type VariantTarget = Infer<typeof VariantTargetSchema>

export const SummaryClassSchema = field.object({
    name: field.string(),
    /** `authoringKeyName` of the class's fact; `null` when the class has no fact (it emits no CSS). */
    key: field.nullable(field.string()),
    /** Index into the summary's `modifierLists`, `null` when the class takes no modifier. */
    modifiers: field.nullable(field.integer()),
    /** Index of the class's physical admission requirement, absent when it emits no CSS. */
    admission: field.optional(field.integer()),
    /**
     * Index into the summary's `propertyLists`: the properties of the class's fact at its target (keys-and-merging
     * §3.1 step 4). Absent when they are its key alone, or none (`summaryClassProperties`).
     */
    properties: field.optional(field.integer()),
    /** Present when Tailwind parses the class as a static utility (`flex`, `inline-block`), never as a root's value. */
    static: field.optional(field.oneOf(true)),
    /**
     * The fact's target (`ClassFact.target`) when the class styles another element: the selector as the fact writes it
     * (`&::placeholder`). Absent for the element itself.
     */
    target: field.optional(field.string()),
})
export type SummaryClass = Infer<typeof SummaryClassSchema>

/**
 * A key's example class (`keyClassGroups`: the first class of its first group that styles the element and is not a
 * negative root's, else of its first group) and the declarations Tailwind writes for it, custom properties aside, each
 * `property: value` as written (theme variables unresolved): on the element, or at `target` when it writes none there.
 */
export const KeyExampleSchema = field.object({
    key: field.string(),
    name: field.string(),
    declarations: field.array(field.string()),
    /** The other element the declarations are written at (`&::placeholder`); absent for the element itself. */
    target: field.optional(field.string()),
})
export type KeyExample = Infer<typeof KeyExampleSchema>

/** The fields of `CatalogueSummary`, for a record that keeps a summary in a form of its own (Level 1's store form). */
export const catalogueSummaryFields = {
    tailwind: TailwindPackageSchema,
    /** The digest of the knowledge the summary describes (Level 1, or Level 1 ⊕ Level 2). */
    digest: field.string(),
    prefix: field.nullable(field.string()),
    /** Every class of the state, in the knowledge's catalogue order. */
    classes: field.array(SummaryClassSchema),
    modifierLists: field.array(field.array(field.string())),
    admissionSignatures: field.array(AdmissionSignatureSchema),
    /** The classes' property lists, interned in first-use order. */
    propertyLists: field.array(field.array(field.string())),
    /** One example per key with classes, in UTF-8 order of the keys. */
    examples: field.array(KeyExampleSchema),
    variants: field.array(VariantRecordSchema),
    namespaces: field.array(RootNamespaceRecordSchema),
    variantTargets: field.array(VariantTargetSchema),
    /**
     * The digest of the knowledge without the project state (`digest` is this with `reads`); absent for Level 1, whose
     * digest has no project state.
     */
    base: field.optional(field.string()),
    /**
     * The project state the summary covers (`userStateReads` of its load's reads); absent for Level 1, which covers none.
     * What reads more while its probes are answered (a plugin that reads a file or variable for a class) is not a
     * function of the summary.
     */
    reads: field.optional(field.array(StateReadSchema)),
    /** A suggested modifier for a root whose classes list none. */
    rootModifiers: field.optional(
        field.array(field.tuple(field.string(), field.string()))
    ),
}
export const CatalogueSummary = defineRecord(
    'tx-catalogue-summary',
    catalogueSummaryFields
)
export type CatalogueSummary = Infer<typeof CatalogueSummary.schema>

/**
 * What `sameKnowledge` and `sameState` read of a summary: its digests and its reads. The reply of a `level2` that asks
 * for no summary (`summary: false`), for a caller that holds the summary already.
 */
export const SummaryIdentitySchema = field.object({
    digest: catalogueSummaryFields.digest,
    base: catalogueSummaryFields.base,
    reads: catalogueSummaryFields.reads,
})
export type SummaryIdentity = Infer<typeof SummaryIdentitySchema>

/**
 * The properties a summary class's fact sets at its target: its `propertyLists` entry, else its key alone, or none for
 * a class without a fact or under `utilities` (which sets no property).
 */
export function summaryClassProperties(
    summary: Pick<CatalogueSummary, 'propertyLists'>,
    entry: SummaryClass
): readonly string[] {
    return entry.properties === undefined
        ? impliedClassProperties(entry.key)
        : (summary.propertyLists[entry.properties] ?? [])
}

/** The properties a summary leaves unsaid for a class of `key`: the key alone; none without a fact or under `utilities`. */
export function impliedClassProperties(key: string | null): readonly string[] {
    return key === null || key === 'utilities' ? [] : [key]
}

/**
 * Every key's functional roots (keys-and-merging §5): a functional utility of the state belongs to a key when it is a
 * `-` prefix of a class of that key, after the theme prefix and a leading `-` (`-mt-4` is under `mt`). UTF-8 order.
 * Variables and tokens choose among them by probe; the compiler and the types read the same roots (I8).
 */
export function keyRoots(
    summary: Pick<CatalogueSummary, 'classes' | 'namespaces' | 'prefix'>,
    knownRootOf?: (name: string) => string | null
): ReadonlyMap<string, readonly string[]> {
    const functional = new Set(summary.namespaces.map((entry) => entry.root))
    const lead = summary.prefix === null ? '' : `${summary.prefix}:`
    const byKey = new Map<string, Set<string>>()
    const ancestors = new Map<string, readonly string[]>()
    const prefixesOf = (name: string): string[] => {
        const result: string[] = []
        for (
            let dash = name.indexOf('-');
            dash > 0;
            dash = name.indexOf('-', dash + 1)
        ) {
            const root = name.slice(0, dash)
            if (functional.has(root)) result.push(root)
        }
        return result
    }
    for (const { name, key } of summary.classes) {
        if (key === null) continue
        const bare = name.startsWith(lead) ? name.slice(lead.length) : name
        if (knownRootOf !== undefined && !bare.startsWith('-')) {
            const root = knownRootOf(name)
            if (root === null) continue
            let known = ancestors.get(root)
            if (known === undefined) {
                known = prefixesOf(root)
                ancestors.set(root, known)
            }
            if (known.length === 0 && bare.length === root.length) continue
            let roots = byKey.get(key)
            if (!roots) byKey.set(key, (roots = new Set()))
            for (const ancestor of known) roots.add(ancestor)
            if (bare.length > root.length) roots.add(root)
            continue
        }
        // Negative spellings use the positive root even without a negative twin.
        const positive = bare.startsWith('-') ? bare.slice(1) : bare
        for (
            let dash = positive.indexOf('-');
            dash > 0;
            dash = positive.indexOf('-', dash + 1)
        ) {
            const root = positive.slice(0, dash)
            if (!functional.has(root)) continue
            let roots = byKey.get(key)
            if (!roots) byKey.set(key, (roots = new Set()))
            roots.add(root)
        }
    }
    return new Map(
        [...byKey].map(([key, roots]) => [key, [...roots].sort(compareUtf8)])
    )
}

/**
 * Whether `loaded`, a state loaded again for a revision's work, has the knowledge `revision` was built from: the same
 * digest, or the same digest of everything but the project's reads (`CatalogueSummary.base`). What the project's files
 * and variables hold is the caller's to check, by path (a candidate query's committed reads).
 */
export function sameKnowledge(
    revision: SummaryIdentity,
    loaded: SummaryIdentity
): boolean {
    return (
        loaded.digest === revision.digest ||
        (revision.base !== undefined && loaded.base === revision.base)
    )
}

/**
 * Whether `loaded`, a state loaded again for a revision's work, is the state `revision` was built from: the same
 * knowledge (`sameKnowledge`), and reads of which one holds the other. A state's reads depend on what its process did
 * before: a cached plugin carries what it read while classifying, for this entry or another, and a fresh process makes
 * that read only once a class needs it. So either can know more reads than the other, and those are no change; a file
 * or variable read with other bytes is in each and not the other.
 */
export function sameState(
    revision: SummaryIdentity,
    loaded: SummaryIdentity
): boolean {
    if (loaded.digest === revision.digest) return true
    if (!sameKnowledge(revision, loaded)) return false
    const before = revision.reads ?? []
    const after = loaded.reads ?? []
    return holdsReads(after, before) || holdsReads(before, after)
}
