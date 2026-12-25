/** What the oracle asks a child process for, and what it answers: plain data, checked where it is received. */
import {
    anyOf,
    arrayOf,
    type Guard,
    isBoolean,
    isCount,
    isString,
    literalOf,
    nullable,
    pairOf,
    recordOf,
} from './guards.ts'
import type { OracleSheet, VariantKind } from './installed.ts'

/** A theme entry as the oracle compares it: its raw key without the installation prefix, its value and options. */
export interface ThemeFact {
    readonly key: string
    readonly value: string
    readonly options: number
}

/** The registries and theme of a stylesheet's design system. */
export interface RegistryAnswer {
    readonly prefix: string | null
    readonly statics: readonly string[]
    /** Every functional root, with how many registrations it has. */
    readonly functional: readonly (readonly [root: string, count: number])[]
    readonly variants: readonly (readonly [name: string, kind: VariantKind])[]
    readonly theme: readonly ThemeFact[]
    /** The companion values of the theme (`companions.ts`). */
    readonly companions: readonly string[]
}

/** Functional roots crossed with words. `prefilter` drops a pair whose registrations compile to nothing. */
export interface CrossRequest {
    readonly roots: readonly string[]
    readonly words: readonly string[]
    readonly prefilter: boolean
}

export type OracleTask =
    | { readonly kind: 'registry' }
    /** Every finite word the loaded Tailwind holds in memory (`held_words.ts`). */
    | { readonly kind: 'held' }
    /** How the functional roots read a value, where nobody reviewed it (`value_reads.ts`). */
    | { readonly kind: 'reads' }
    /** Whole unprefixed names, and crosses: which print CSS. */
    | {
          readonly kind: 'classes'
          readonly names: readonly string[]
          readonly crosses: readonly CrossRequest[]
      }
    /** Variant segments proposed from each registered variant and `words`. */
    | { readonly kind: 'variants'; readonly words: readonly string[] }
    /** Candidates exactly as spelled: the CSS each prints. */
    | { readonly kind: 'css'; readonly candidates: readonly string[] }

export interface ClassesAnswer {
    /** The unprefixed names that print CSS. */
    readonly names: readonly string[]
    /** How many (root, word) pairs the crosses held. */
    readonly pairs: number
}

export interface VariantSegment {
    readonly segment: string
    readonly variant: string
    readonly kind: VariantKind
    /** Prints a rule on a neutral class. */
    readonly live: boolean
    /** Tailwind parses it. */
    readonly parsed: boolean
}

export interface VariantsAnswer {
    readonly segments: readonly VariantSegment[]
    /** The functional variants that take any word (`data`, `aria`): their values come from no theme. */
    readonly open: readonly string[]
}

/** A way a functional root reads a candidate's value. */
export interface ValueRead {
    readonly root: string
    /** The read, with the value written `value`: `value.split("-")`. */
    readonly read: string
}

export interface OracleAnswers {
    readonly registry: RegistryAnswer
    readonly held: readonly string[]
    readonly reads: readonly ValueRead[]
    readonly classes: ClassesAnswer
    readonly variants: VariantsAnswer
    readonly css: readonly (string | null)[]
}

export interface OracleRequest {
    /** The `tailwindcss` package directory. */
    readonly tailwind: string
    readonly sheet: OracleSheet
    readonly task: OracleTask
}

export type OracleReply<K extends keyof OracleAnswers> =
    | { readonly ok: true; readonly answer: OracleAnswers[K] }
    | { readonly ok: false; readonly error: string }

const isKind = literalOf<VariantKind>(
    'static',
    'functional',
    'compound',
    'arbitrary'
)

const ANSWERS: {
    readonly [K in keyof OracleAnswers]: Guard<OracleAnswers[K]>
} = {
    registry: recordOf<RegistryAnswer>({
        prefix: nullable(isString),
        statics: arrayOf(isString),
        functional: arrayOf(pairOf(isString, isCount)),
        variants: arrayOf(pairOf(isString, isKind)),
        theme: arrayOf(
            recordOf<ThemeFact>({
                key: isString,
                value: isString,
                options: isCount,
            })
        ),
        companions: arrayOf(isString),
    }),
    held: arrayOf(isString),
    reads: arrayOf(recordOf<ValueRead>({ root: isString, read: isString })),
    classes: recordOf<ClassesAnswer>({
        names: arrayOf(isString),
        pairs: isCount,
    }),
    variants: recordOf<VariantsAnswer>({
        open: arrayOf(isString),
        segments: arrayOf(
            recordOf<VariantSegment>({
                segment: isString,
                variant: isString,
                kind: isKind,
                live: isBoolean,
                parsed: isBoolean,
            })
        ),
    }),
    css: arrayOf(nullable(isString)),
}

type TaskOf<K extends OracleTask['kind']> = Extract<
    OracleTask,
    { readonly kind: K }
>

const TASKS: {
    readonly [K in OracleTask['kind']]: Guard<TaskOf<K>>
} = {
    registry: recordOf<TaskOf<'registry'>>({ kind: literalOf('registry') }),
    held: recordOf<TaskOf<'held'>>({ kind: literalOf('held') }),
    reads: recordOf<TaskOf<'reads'>>({ kind: literalOf('reads') }),
    classes: recordOf<TaskOf<'classes'>>({
        kind: literalOf('classes'),
        names: arrayOf(isString),
        crosses: arrayOf(
            recordOf<CrossRequest>({
                roots: arrayOf(isString),
                words: arrayOf(isString),
                prefilter: isBoolean,
            })
        ),
    }),
    variants: recordOf<TaskOf<'variants'>>({
        kind: literalOf('variants'),
        words: arrayOf(isString),
    }),
    css: recordOf<TaskOf<'css'>>({
        kind: literalOf('css'),
        candidates: arrayOf(isString),
    }),
}

const isTask = (value: unknown): value is OracleTask =>
    Object.values(TASKS).some((task) => task(value))

const isFailure = recordOf<{ readonly ok: false; readonly error: string }>({
    ok: literalOf<false>(false),
    error: isString,
})

/** A child's message, checked: the reply to a task of `kind`. */
export function isReply<K extends keyof OracleAnswers>(
    kind: K,
    value: unknown
): value is OracleReply<K> {
    const answered = recordOf<{
        readonly ok: true
        readonly answer: OracleAnswers[K]
    }>({ ok: literalOf<true>(true), answer: ANSWERS[kind] })
    return anyOf(answered, isFailure)(value)
}

/** A parent's message, checked by the child. */
export const isRequest = recordOf<OracleRequest>({
    tailwind: isString,
    sheet: recordOf<OracleSheet>({ base: isString, css: isString }),
    task: isTask,
})
