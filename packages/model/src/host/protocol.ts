import {
    NamespaceGroupSchema,
    ReadSet,
    TailwindEvidence,
} from '../knowledge/evidence.ts'
import { ThemeSurface } from '../knowledge/theme_surface.ts'
import {
    field,
    type Infer,
    recordOf,
    defineRecord,
    ownValue,
    RecordDecodeError,
    type RecordType,
    type Schema,
} from '../records/define_record.ts'
import { CandidateFormAnswerSchema } from './candidate_form.ts'
import { FactAnswerSchema } from './class_fact_record.ts'
import { byFlag, deferred, jsonValue } from './schemas.ts'
import {
    CatalogueSummary,
    type SummaryIdentity,
    SummaryIdentitySchema,
    VariantTargetSchema,
} from './summary.ts'

/**
 * The user-code host protocol (architecture §10.1), format 1. The session sends `HostRequest` envelopes; the host answers each
 * with exactly one `HostResponse` of the same `id`, whose `result` the session validates by the request's kind
 * (`HOST_RESULTS`). Both sides validate everything they receive. No Tailwind object crosses the boundary.
 */

/**
 * The CSS of an entry's theme projection (`ThemeProjection`, architecture §4.4), appended after the entry file's bytes:
 * `<file>\n<tailwind>\n<values>`. Absent for a tokenless entry.
 */
export const ThemeCssSchema = field.object({
    tailwind: field.string(),
    values: field.string(),
})
export type ThemeCss = Infer<typeof ThemeCssSchema>

/** Where in a stylesheet: its absolute path, a 1-based line and a 1-based column. */
const CSS_PLACE = {
    file: field.string(),
    line: field.integer(),
    column: field.integer(),
}

/**
 * The project's own stylesheets against an entry's projection: each `@theme` variable a token also declares
 * (TX1257), and the first `@custom-variant dark` the projection's mode condition replaces (TX1268).
 */
export const ThemeConflictsSchema = field.object({
    duplicates: field.array(
        field.object({ variable: field.string(), ...CSS_PLACE })
    ),
    darkVariant: field.nullable(field.object(CSS_PLACE)),
})
export type ThemeConflicts = Infer<typeof ThemeConflictsSchema>

export const EntrySourceSchema = field.variant('kind', {
    file: field.object({
        kind: field.oneOf('file'),
        path: field.string(),
        theme: field.optional(ThemeCssSchema),
        /**
         * The stylesheet's bytes in place of the file's: a proposal's overlay. Only a proposal host is sent
         * one; the read is recorded with these bytes' digest.
         */
        text: field.optional(field.string()),
    }),
    inline: field.object({
        kind: field.oneOf('inline'),
        css: field.string(),
        base: field.string(),
    }),
})
export type EntrySource = Infer<typeof EntrySourceSchema>

export const ScanContentSchema = field.object({
    /** The text Oxide scans: a file's projected bytes (TX regions blanked) or any source. */
    content: field.string(),
    /** The file extension that picks Oxide's pre-processor (`tsx`, `vue`, `html`). */
    extension: field.string(),
})
export type ScanContent = Infer<typeof ScanContentSchema>

/** A source glob of the entry's CSS: `@source "…"` (`negated` for `@source not "…"`, Tailwind 4.1+). */
export const SourceEntrySchema = field.object({
    base: field.string(),
    pattern: field.string(),
    negated: field.boolean(),
})
export type SourceEntry = Infer<typeof SourceEntrySchema>

const SourceRootSchema = field.object({
    base: field.string(),
    pattern: field.string(),
})

/**
 * Where Tailwind's automatic source detection starts: `null` for the project root, `'none'` for `source(none)`, or
 * the glob of `source("…")`.
 */
export const AutoSourceSchema: Schema<
    null | 'none' | Infer<typeof SourceRootSchema>
> = {
    expected: "null, 'none' or { base, pattern }",
    parse: (value, path) =>
        value === null || value === 'none'
            ? value
            : SourceRootSchema.parse(value, path),
}
export type AutoSource = Infer<typeof AutoSourceSchema>

/**
 * Where the host finds and puts the Level 1 store record. `read` is the record file when the store has one; `write` a
 * staged path the session adopts when the host wrote it. Both are written under `key`, the record's key digest.
 */
export const StoredLevelOneSchema = field.object({
    key: field.string(),
    read: field.nullable(field.string()),
    write: field.nullable(field.string()),
})
export type StoredLevelOne = Infer<typeof StoredLevelOneSchema>

/** The actual committed build output and the candidates it was built for. */
const CommittedRuleSheetSchema = field.object({
    css: field.string(),
    candidates: field.array(field.string()),
})
export type CommittedRuleSheet = Infer<typeof CommittedRuleSheetSchema>

const ID = field.integer()
const request = <
    const K extends string,
    const F extends Record<string, Schema<unknown>>,
>(
    kind: K,
    fields: F
) => field.object({ id: ID, kind: field.oneOf(kind), ...fields })

export const HostRequest = recordOf(
    'tx-host-request',
    field.variant('kind', {
        loadState: request('loadState', {
            root: field.string(),
            entry: EntrySourceSchema,
        }),
        level1: request('level1', {
            root: field.string(),
            /** The knowledge store's Level 1 record (`LevelOneRecord`) by path; `null` without a store (`--no-cache`). */
            stored: field.nullable(StoredLevelOneSchema),
            /**
             * The loaded state's theme prefix: Level 1 of a prefixed project is Tailwind's stylesheet under the same
             * prefix (`@import "tailwindcss" prefix(tw);`), so both name every class alike (`tw:p-4`).
             */
            prefix: field.nullable(field.string()),
            /**
             * Whether the reply carries Level 1's summary. The session never reads it (Level 2's summary is the
             * project's); tools that record Level 1 alone ask for it, so a reload does not move 23k classes over IPC.
             */
            summary: field.boolean(),
        }),
        level2: request('level2', {
            /**
             * Whether the reply carries Level 2's summary (`LevelTwoResultSchema`). Without it the host still derives (or
             * keeps) the state's knowledge and answers facts under it, and replies with the summary's identity alone
             * (`LevelTwoIdentitySchema`): for a session that holds the summary already (a stored Level 2), so the host
             * does not build or move 24k classes it would discard.
             */
            summary: field.boolean(),
        }),
        /**
         * New theme values for the loaded state: its CSS becomes `<file>\n<tailwind>\n<values>` with the same
         * `tailwind` half, so knowledge stays; only the retained compiler is rebuilt.
         */
        themeValues: request('themeValues', { values: field.string() }),
        facts: request('facts', {
            candidates: field.array(field.string()),
            /** Classes written in one array value (keys-and-merging §4.7), each ordered by one `getClassOrder` (TX1211). */
            bundles: field.array(field.array(field.string())),
            /** Whether a class that emits no CSS comes with its nearest classes (TX1202), each verified by a compile. */
            suggest: field.boolean(),
            /** Whether the reply includes per-candidate fact answers; defaults to `!rules` when omitted. */
            answers: field.optional(field.boolean()),
            /** Whether the reply includes Tailwind's complete, candidate-specific CSS rules. */
            rules: field.boolean(),
            /** Whether the reply also includes Tailwind's parsed candidate forms (for single-trip `validate`). */
            forms: field.optional(field.boolean()),
            /** The session's committed sheet, which may predate the host's loaded state. */
            committedRules: field.optional(CommittedRuleSheetSchema),
        }),
        /** How Tailwind parses and prints each candidate under the loaded state (a candidate query's `validate`). */
        candidateForms: request('candidateForms', {
            candidates: field.array(field.string()),
        }),
        build: request('build', { candidates: field.array(field.string()) }),
        /** CSS for exactly `candidates` from a fresh compile; `inline: false` leaves `@source inline()` out. */
        buildExact: request('buildExact', {
            candidates: field.array(field.string()),
            inline: field.boolean(),
        }),
        /** The authored companion, compiled with generated sources as definitions only (library reference F). */
        authoredCss: request('authoredCss', { foundation: field.string() }),
        scan: request('scan', {
            /** The project root Oxide is resolved from (TX1405 when it cannot be). */
            root: field.string(),
            /** Absolute files Oxide reads itself. */
            files: field.array(field.string()),
            contents: field.array(ScanContentSchema),
        }),
        files: request('files', {
            /** The project root Oxide is resolved from, and where automatic detection starts. */
            root: field.string(),
            sources: field.array(SourceEntrySchema),
            /** Adds automatic detection from `root` (an entry whose `autoSource` is `null`). */
            auto: field.boolean(),
        }),
        evidence: request('evidence', {}),
        /**
         * The root's Tailwind and Oxide as a build resolves them, and where each of `packages` resolves from the root
         * (`tx doctor`). Loads no state.
         */
        environment: request('environment', {
            root: field.string(),
            packages: field.array(field.string()),
        }),
        config: request('config', {
            root: field.string(),
            path: field.string(),
        }),
        readSet: request('readSet', {}),
        stateReads: request('stateReads', {}),
        reset: request('reset', {}),
        dispose: request('dispose', {}),
    })
)
export type HostRequest = Infer<typeof HostRequest.schema>
export type HostRequestKind = HostRequest['kind']
/** A request without its `id`: what a caller asks. */
export type HostRequestBody = HostRequest extends infer R
    ? R extends { id: number }
        ? Omit<R, 'id'>
        : never
    : never

/** Why a request failed inside the host. */
export const HostFailureReasonSchema = field.oneOf(
    'tailwind-missing',
    'tailwind-unsupported',
    'oxide-unavailable',
    'entry-failed',
    'module-failed',
    'config-failed',
    'config-not-serializable',
    'not-loaded',
    'invalid-request',
    'internal'
)
export type HostFailureReason = Infer<typeof HostFailureReasonSchema>

export const HostFailureSchema = field.object({
    reason: HostFailureReasonSchema,
    message: field.string(),
    /** Paths read or attempted by a rejected stylesheet load; never a committed read set. */
    recoveryFiles: field.optional(field.array(field.string())),
    /** The stylesheet the failure is about, absolute, with its line and column when the project's Tailwind names them. */
    place: field.optional(
        field.object({
            file: field.string(),
            line: field.nullable(field.integer()),
            column: field.nullable(field.integer()),
            /** Whether the error is in `file` itself, not only in it or a stylesheet it imports. */
            exact: field.boolean(),
        })
    ),
})
export type HostFailure = Infer<typeof HostFailureSchema>

/** The diagnostic a host failure is reported as (architecture §9): TX0001 config, TX1402, TX1404, TX1405, TX1406 protocol. */
export type HostFailureCode =
    | 'TX0001'
    | 'TX1402'
    | 'TX1404'
    | 'TX1405'
    | 'TX1406'

const FAILURE_CODES: Readonly<Record<HostFailureReason, HostFailureCode>> = {
    'tailwind-missing': 'TX1402',
    'entry-failed': 'TX1402',
    'module-failed': 'TX1402',
    'not-loaded': 'TX1402',
    internal: 'TX1402',
    'tailwind-unsupported': 'TX1404',
    'oxide-unavailable': 'TX1405',
    'config-failed': 'TX0001',
    'config-not-serializable': 'TX0001',
    'invalid-request': 'TX1406',
}

/** The code of a host failure: the one table the host client and `tx doctor` both read. */
export function hostFailureCode(failure: HostFailure): HostFailureCode {
    return FAILURE_CODES[failure.reason]
}

export const LoadStateResultSchema = field.object({
    version: field.string(),
    /** The resolved Tailwind package directory. */
    packageDir: field.string(),
    /** Everything the process read so far: what a reply's reads are checked against before the next request. */
    readSet: ReadSet.schema,
    /**
     * What this state read, whatever the process read before it: its stylesheets, and the modules it imports with all
     * their first import read (a cached module included). A revision's inputs and Level 2's key are made of these.
     */
    stateReads: ReadSet.schema,
    /** The entry's `@source` globs as Tailwind's `compile()` gives them (`globs` on 4.0, never negated there). */
    sources: field.array(SourceEntrySchema),
    autoSource: AutoSourceSchema,
    /** The theme prefix (`prefix(tw)`), `null` without one: every candidate of the state starts with it. */
    prefix: field.nullable(field.string()),
    /** What the project's stylesheets do against the entry's projection; empty without one. */
    themeConflicts: ThemeConflictsSchema,
})

export const LevelOneResultSchema = field.object({
    /** Level 1's summary when the request asked for it, else `null`. */
    summary: field.nullable(CatalogueSummary.schema),
    /** Level 1's theme surface: the compiler's theme pass reads it before the state that holds the projection loads. */
    surface: ThemeSurface.schema,
    stored: field.object({
        /** `hit`: Level 1 came from the record; `invalid`: the record was truncated, corrupt or of another key. */
        read: field.oneOf('none', 'hit', 'invalid'),
        /** Whether the host wrote the record to `stored.write`. */
        written: field.boolean(),
    }),
})

export const LevelTwoResultSchema = field.object({
    summary: CatalogueSummary.schema,
    /** The loaded state's theme surface: the compiler's checks after the load (TX1251, TX1265) read it. */
    surface: ThemeSurface.schema,
    /**
     * TX1407: the project's utility roots whose theme namespace requests differ between the state with its
     * projection and the entry CSS alone; empty without a projection.
     */
    namespaceChanges: field.array(
        field.object({
            root: field.string(),
            composed: field.array(NamespaceGroupSchema),
            environment: field.array(NamespaceGroupSchema),
        })
    ),
    /** Level 1 classes whose CSS the project changed. */
    changed: field.array(field.string()),
    /** Classes Level 1 does not have. */
    added: field.array(field.string()),
    /** Level 1 classes the project's catalogue lacks. */
    removed: field.array(field.string()),
    /**
     * Utility names the project registers differently from Level 1 (`@utility`, plugins, configs), UTF-8 order;
     * `null` when registrations were not recorded. `adapter-only` trust refuses a package class under one.
     */
    declared: field.nullable(field.array(field.string())),
})

/** The reply of `level2` with `summary: false`: what `sameState` reads of the summary the host derived. */
export const LevelTwoIdentitySchema = SummaryIdentitySchema
export type LevelTwoIdentity = SummaryIdentity

export const FactsResultSchema = field.object({
    /** One answer per asked candidate, keyed by the candidate as written. */
    answers: field.dictionary(FactAnswerSchema),
    /**
     * One per asked bundle, in its order: each class's position in one `getClassOrder` over the bundle, a decimal
     * string, `null` when Tailwind gives it none. Positions compare only within their bundle.
     */
    orders: field.array(field.array(field.nullable(field.string()))),
    /** Present only for a candidate-rules request; `null` means Tailwind emitted no candidate rule. */
    rules: field.optional(field.dictionary(field.nullable(field.string()))),
    /** Present only when `forms: true` was requested on a `facts` call. */
    forms: field.optional(field.dictionary(CandidateFormAnswerSchema)),
})

export const EvidenceResultSchema = field.object({
    evidence: TailwindEvidence.schema,
    variantTargets: field.array(VariantTargetSchema),
})

/** An installed package: its version and its real directory. */
export const InstalledPackageSchema = field.object({
    version: field.string(),
    path: field.string(),
})
export type InstalledPackage = Infer<typeof InstalledPackageSchema>

/** Tailwind or Oxide as a build loads it: installed and loadable, or the failure a build would report. */
export const ProvidedPackageSchema = field.variant('status', {
    found: field.object({
        status: field.oneOf('found'),
        version: field.string(),
        path: field.string(),
    }),
    failed: field.object({
        status: field.oneOf('failed'),
        failure: HostFailureSchema,
    }),
})
export type ProvidedPackage = Infer<typeof ProvidedPackageSchema>

export const EnvironmentResultSchema = field.object({
    tailwind: ProvidedPackageSchema,
    oxide: ProvidedPackageSchema,
    /** Each asked package, `null` when it does not resolve from the root. */
    packages: field.dictionary(field.nullable(InstalledPackageSchema)),
})

const EMPTY = field.object({})

/** The result schema of each request kind. */
export const HOST_RESULTS = {
    loadState: LoadStateResultSchema,
    level1: LevelOneResultSchema,
    level2: LevelTwoResultSchema,
    themeValues: EMPTY,
    facts: FactsResultSchema,
    candidateForms: field.object({
        /** One answer per asked candidate, keyed by the candidate as written. */
        answers: field.dictionary(CandidateFormAnswerSchema),
    }),
    build: field.object({ css: field.string() }),
    buildExact: field.object({ css: field.string() }),
    authoredCss: field.object({
        css: field.string(),
        tokenReads: field.array(field.string()),
    }),
    scan: field.object({ candidates: field.array(field.string()) }),
    /** Absolute, in UTF-8 order. */
    files: field.object({ files: field.array(field.string()) }),
    evidence: EvidenceResultSchema,
    environment: EnvironmentResultSchema,
    config: field.object({ data: jsonValue, readSet: ReadSet.schema }),
    readSet: ReadSet.schema,
    stateReads: ReadSet.schema,
    reset: EMPTY,
    dispose: EMPTY,
} satisfies Record<HostRequestKind, Schema<unknown>>

export type HostResults = {
    readonly [K in HostRequestKind]: Infer<(typeof HOST_RESULTS)[K]>
}

/** Validates a reply against its request as well as its result schema. */
export function parseHostResult(
    body: HostRequestBody,
    value: unknown
): HostResults[HostRequestKind] | LevelTwoIdentity {
    const path = '$.value.result'
    if (body.kind === 'level2' && !body.summary)
        return LevelTwoIdentitySchema.parse(value, path)
    if (body.kind === 'facts') {
        const result = HOST_RESULTS.facts.parse(value, path)
        const needRules = body.rules
        const needAnswers = body.answers ?? !body.rules
        const needForms = body.forms === true
        for (const candidate of body.candidates) {
            if (
                needRules &&
                (result.rules === undefined ||
                    ownValue<unknown>(result.rules, candidate) === undefined)
            )
                throw new RecordDecodeError(
                    `${path}.rules[${JSON.stringify(candidate)}]`,
                    'an own rules result for the requested candidate',
                    undefined
                )
            if (
                needAnswers &&
                ownValue<unknown>(result.answers, candidate) === undefined
            )
                throw new RecordDecodeError(
                    `${path}.answers[${JSON.stringify(candidate)}]`,
                    'an own answer for the requested candidate',
                    undefined
                )
            if (
                needForms &&
                (result.forms === undefined ||
                    ownValue<unknown>(result.forms, candidate) === undefined)
            )
                throw new RecordDecodeError(
                    `${path}.forms[${JSON.stringify(candidate)}]`,
                    'an own candidate form answer for the requested candidate',
                    undefined
                )
        }
        return result
    }
    if (body.kind === 'candidateForms') {
        const result = HOST_RESULTS.candidateForms.parse(value, path)
        for (const candidate of body.candidates)
            if (ownValue<unknown>(result.answers, candidate) === undefined)
                throw new RecordDecodeError(
                    `${path}.answers[${JSON.stringify(candidate)}]`,
                    'an own answer for the requested candidate',
                    undefined
                )
        return result
    }
    return HOST_RESULTS[body.kind].parse(value, path)
}

const answered = {
    id: ID,
    /** The digest of everything the host has executed or read so far. */
    readSetDigest: field.string(),
    /** Time the host spent on the request, IPC excluded. */
    computeMs: field.number(),
}

export const HostResponse = recordOf(
    'tx-host-response',
    byFlag(
        'ok',
        field.object({ ...answered, ok: field.oneOf(true), result: deferred }),
        field.object({
            ...answered,
            ok: field.oneOf(false),
            failure: HostFailureSchema,
        })
    )
)
export type HostResponse = Infer<typeof HostResponse.schema>

/** The host's first message: it is ready for requests. */
export const HostReady = defineRecord('tx-host-ready', { node: field.string() })
export type HostReady = Infer<typeof HostReady.schema>

/** A message on the IPC pipe: `{ format: 1, record, value }`, validated by `RecordType.from`. */
export interface Envelope {
    readonly format: 1
    readonly record: string
    readonly value: unknown
}

/** Wraps a value in its record's envelope; the receiver validates it with `type.from`. */
export function envelopeOf<T>(type: RecordType<T>, value: T): Envelope {
    return { format: 1, record: type.name, value }
}
