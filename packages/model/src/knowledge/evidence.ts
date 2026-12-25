import { hashObject } from '../hash.ts'
import { defineRecord, field, type Infer } from '../records/define_record.ts'
import { compareUtf8 } from '../text/utf8.ts'

/**
 * Evidence (architecture §4.1, §10.1): what the user's own Tailwind says about its
 * classes, captured inside the user-code host and read only by knowledge
 * derivation. Format 1. Nothing here is a TX-owned Tailwind fact: the host
 * copies Tailwind's own answers. These are the `TailwindHost` protocol's
 * record types; `@tailwind-x/tailwind` produces them.
 */

/** The first result of `parseCandidate`. */
export const CandidateRecordSchema = field.object({
    kind: field.oneOf('static', 'functional', 'arbitrary'),
    /** The utility root; for an arbitrary property `[property:value]`, the property. */
    root: field.string(),
    /** Whether a functional candidate has a value (`size-4` yes, `divide-y` no). */
    hasValue: field.boolean(),
    /** The modifier as written: named bare (`50`), arbitrary in brackets (`[50%]`). */
    modifier: field.nullable(field.string()),
    important: field.boolean(),
    negative: field.boolean(),
})
export type CandidateRecord = Infer<typeof CandidateRecordSchema>

/**
 * One declaration of a class's compiled AST. `path` is its nesting below the
 * class's own rule: nested rule selectors as Tailwind writes them (with `&`)
 * and at-rules as `"<@name> <params>"`, outermost first; `[]` is the element.
 */
export const AstDeclarationSchema = field.object({
    property: field.string(),
    value: field.string(),
    important: field.boolean(),
    path: field.array(field.string()),
})
export type AstDeclaration = Infer<typeof AstDeclarationSchema>

/** One root node of `compileAstNodes`, flattened to its declarations. */
export const AstEntrySchema = field.object({
    /** `rule` when the root node is a rule, `at-rule` when an at-rule wraps the class's rule. */
    top: field.oneOf('rule', 'at-rule'),
    /** The root rule's selector when it is not the class's own; `null` when it is. */
    topSelector: field.nullable(field.string()),
    declarations: field.array(AstDeclarationSchema),
})
export type AstEntry = Infer<typeof AstEntrySchema>

/** An `@property` registration a class brings to the stylesheet root. */
export const PropertyRegistrationSchema = field.object({
    name: field.string(),
    syntax: field.nullable(field.string()),
    inherits: field.nullable(field.string()),
    initialValue: field.nullable(field.string()),
})
export type PropertyRegistration = Infer<typeof PropertyRegistrationSchema>

/** One class of a stylesheet: its parse, its compiled AST and its order. */
export const CatalogueClassSchema = field.object({
    name: field.string(),
    /** Index into the evidence's `modifierLists`, `null` when the class takes no modifier. */
    modifiers: field.nullable(field.integer()),
    /** `getClassOrder` position over the evidence's classes, a decimal string; `null` when Tailwind gives none. */
    order: field.nullable(field.string()),
    /** The first result of `parseCandidate`, `null` when the class does not parse. */
    candidate: field.nullable(CandidateRecordSchema),
    entries: field.array(AstEntrySchema),
    properties: field.array(PropertyRegistrationSchema),
    /** Every theme key the class's compile looked up, found or not, each once, in lookup order. */
    themeKeys: field.array(field.string()),
    /** Every theme namespace the class's compile enumerated (`--breakpoint` for `container`), each once. */
    themeNamespaces: field.array(field.string()),
})
export type CatalogueClass = Infer<typeof CatalogueClassSchema>

/**
 * A name Tailwind's state proposes whose compile emits nothing, with that compile's theme reads: a project's theme can
 * make it a class (`inset-shadow` once `--inset-shadow` is set).
 */
export const ClassAttemptSchema = field.object({
    name: field.string(),
    themeKeys: field.array(field.string()),
    themeNamespaces: field.array(field.string()),
})
export type ClassAttempt = Infer<typeof ClassAttemptSchema>

/** What a functional root takes besides the values Tailwind lists for it, as its own compile shows. */
export const RootValueRecordSchema = field.object({
    root: field.string(),
    /** The theme namespaces its compile looks a named value up in. */
    namespaces: field.array(field.string()),
    /** The words of its compile function, each a value it may handle itself. */
    words: field.array(field.string()),
})
export type RootValueRecord = Infer<typeof RootValueRecordSchema>

export const VariantRecordSchema = field.object({
    name: field.string(),
    kind: field.oneOf('static', 'functional', 'compound', 'arbitrary'),
    order: field.integer(),
    /**
     * The segments of the variant a class can be written under, each checked by compiling a class with it: a static
     * variant's name, a functional or compound one's named values (`aria-busy`, `@sm`, `group-hover`).
     */
    segments: field.array(field.string()),
    /**
     * The theme namespaces a compile of the variant resolves a value in (`--breakpoint` for `max-sm`), each once; empty
     * for a variant TX does not probe (compound, arbitrary). A token namespace a variant resolves in is build-static
     * (`themeSurface`).
     */
    themeNamespaces: field.array(field.string()),
})
export type VariantRecord = Infer<typeof VariantRecordSchema>

export const ThemeOptionSchema = field.oneOf(
    'inline',
    'reference',
    'default',
    'static'
)
export type ThemeOption = Infer<typeof ThemeOptionSchema>

/** A theme entry: its variable, value and `@theme` options. */
export const ThemeEntryRecordSchema = field.object({
    key: field.string(),
    value: field.string(),
    options: field.array(ThemeOptionSchema),
})
export type ThemeEntryRecord = Infer<typeof ThemeEntryRecordSchema>

/** One suggestion group of a root: the namespaces its values and modifiers come from. */
export const NamespaceGroupSchema = field.object({
    values: field.array(field.string()),
    modifiers: field.array(field.string()),
})
export type NamespaceGroupRecord = Infer<typeof NamespaceGroupSchema>

/** The theme namespaces a functional root requests while Tailwind answers `getCompletions`. */
export const RootNamespaceRecordSchema = field.object({
    root: field.string(),
    groups: field.array(NamespaceGroupSchema),
    /** Whether the recorded calls paired with the groups (value call first); `false` flags a guessed split. */
    paired: field.boolean(),
})
export type RootNamespaceRecord = Infer<typeof RootNamespaceRecordSchema>

export const TailwindPackageSchema = field.object({
    version: field.string(),
    /** Over `package.json` and every file the host loaded from the package (architecture §4.3). */
    packageDigest: field.string(),
})
export type TailwindPackageRecord = Infer<typeof TailwindPackageSchema>

/** A utility name and how many registrations it has: the core, `@utility`, plugins and configs each add one. */
export const UtilityRecordSchema = field.object({
    name: field.string(),
    registrations: field.integer(),
})
export type UtilityRecord = Infer<typeof UtilityRecordSchema>

const stateFields = {
    tailwind: TailwindPackageSchema,
    /** The theme prefix (`tw` for Tailwind's `prefix(tw)` import option), `null` without one. */
    prefix: field.nullable(field.string()),
    /** Whether the stylesheet marks every utility `!important`. */
    important: field.boolean(),
    /**
     * Whether per-class theme reads and per-utility registration counts were
     * recorded. Without them a project recompiles every class.
     */
    predictable: field.boolean(),
    theme: field.array(ThemeEntryRecordSchema),
    namespaces: field.array(RootNamespaceRecordSchema),
    /** Every utility name, in UTF-8 order. */
    utilities: field.array(UtilityRecordSchema),
}

/**
 * What a loaded state is without compiling a class (architecture §4.3): enough to
 * predict which classes a project changes against Level 1.
 */
export const StateOutline = defineRecord('tx-state-outline', {
    ...stateFields,
    /** Every class name the state proposes (Tailwind's list, its registry, its roots' values); prediction parses none. */
    classes: field.array(field.string()),
})
export type StateOutline = Infer<typeof StateOutline.schema>

/** The fields of `TailwindEvidence`, for a record that keeps evidence in a form of its own (Level 1's store form). */
export const tailwindEvidenceFields = {
    ...stateFields,
    catalogue: field.array(CatalogueClassSchema),
    modifierLists: field.array(field.array(field.string())),
    /** The proposed names that are no class here: their compile emits nothing. */
    attempts: field.array(ClassAttemptSchema),
    /** What the state's proposals were made from beside Tailwind's own list and registry. */
    rootValues: field.array(RootValueRecordSchema),
    variants: field.array(VariantRecordSchema),
    /** Over every field above. */
    digest: field.string(),
}
/**
 * The evidence of one loaded Tailwind state: Level 1 for `@import
 * "tailwindcss"` alone, otherwise a project state. `catalogue` holds every
 * proposed class whose compile emits CSS, or the classes asked for.
 */
export const TailwindEvidence = defineRecord(
    'tx-tailwind-evidence',
    tailwindEvidenceFields
)
export type TailwindEvidence = Infer<typeof TailwindEvidence.schema>

/**
 * What an entry records: a module's or file's bytes, a stylesheet's or manifest's bytes, a directory's listing
 * (`directory`), a path's presence for a probe (`exists`: `file`, `directory`, `other`), where a name an import chose
 * leads (`link`: its real path, relative to the name's directory), or a variable (`env`).
 */
export const ReadKindSchema = field.oneOf(
    'module',
    'file',
    'stylesheet',
    'manifest',
    'directory',
    'exists',
    'link',
    'env'
)
export type ReadKind = Infer<typeof ReadKindSchema>

export const ReadEntrySchema = field.object({
    kind: ReadKindSchema,
    /** A file relative to the project root (`/`-separated), absolute outside it; a variable's name for `env`. */
    path: field.string(),
    /** The content digest; `null` when the file or variable did not exist. */
    digest: field.nullable(field.string()),
    /** `tailwind` for the Tailwind package's own files (Level 1), `user` for everything else (Level 2). */
    scope: field.oneOf('tailwind', 'user'),
    /**
     * What the read selected, wherever the project and its install sit: a file of an installed package as
     * `node_modules/<package>/<path in it>`, another file relative to the project root, both from the file's real path;
     * a variable's name for `env`. Lookups of one file under several spellings share it.
     */
    selected: field.string(),
})
export type ReadEntry = Infer<typeof ReadEntrySchema>

/** Everything a state's load executed or read: the part of its store key that is not its CSS. */
export const ReadSet = defineRecord('tx-read-set', {
    entries: field.array(ReadEntrySchema),
    digest: field.string(),
})
export type ReadSet = Infer<typeof ReadSet.schema>

/** One read outside the Tailwind package by kind and content, without its path. */
export const StateReadSchema = field.tuple(
    ReadKindSchema,
    field.nullable(field.string())
)
export type StateRead = Infer<typeof StateReadSchema>

/**
 * What `reads` read outside the Tailwind package, by kind and content and without paths, so a project keeps it where it
 * moves: the project state a catalogue summary covers (`CatalogueSummary.reads`). Each observation counts once, by kind,
 * what it selected and its content, and in that order, so neither the spelling of a lookup nor how many spellings
 * reached a file changes the state.
 */
export function userStateReads(
    reads: Pick<ReadSet, 'entries'>
): readonly StateRead[] {
    const observed = new Map<string, ReadEntry>()
    for (const entry of reads.entries)
        if (entry.scope === 'user') observed.set(observationKey(entry), entry)
    return [...observed]
        .sort(([left], [right]) => compareUtf8(left, right))
        .map(([, { kind, digest }]): StateRead => [kind, digest])
}

const observationKey = ({ kind, selected, digest }: ReadEntry): string =>
    `${kind}\0${selected}\0${digest ?? ''}`

/** The digest of `userStateReads`: the project state in a Level 2 digest. */
export function userStateDigest(reads: Pick<ReadSet, 'entries'>): string {
    return hashObject(userStateReads(reads))
}

/**
 * Whether `outer` holds every read of `inner`, as many times as `inner` does: the same files and variables with the
 * same contents, and perhaps more.
 */
export function holdsReads(
    outer: readonly StateRead[],
    inner: readonly StateRead[]
): boolean {
    const counts = new Map<string, number>()
    for (const read of outer) {
        const key = readKey(read)
        counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    for (const read of inner) {
        const key = readKey(read)
        const left = counts.get(key) ?? 0
        if (left === 0) return false
        counts.set(key, left - 1)
    }
    return true
}

function readKey([kind, digest]: StateRead): string {
    return `${kind}\0${digest ?? ''}`
}

/** A root's value and modifier namespaces, each group's unioned, in first-seen order. */
export interface RootNamespaces {
    readonly value: readonly string[]
    readonly modifier: readonly string[]
}

/** The namespaces of every recorded root, by root. */
export function namespacesByRoot(
    records: readonly RootNamespaceRecord[]
): ReadonlyMap<string, RootNamespaces> {
    const byRoot = new Map<string, RootNamespaces>()
    for (const record of records) {
        const value = new Set<string>()
        const modifier = new Set<string>()
        for (const group of record.groups) {
            for (const namespace of group.values) value.add(namespace)
            for (const namespace of group.modifiers) modifier.add(namespace)
        }
        byRoot.set(record.root, { value: [...value], modifier: [...modifier] })
    }
    return byRoot
}
