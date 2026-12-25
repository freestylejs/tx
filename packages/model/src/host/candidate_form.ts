import { field, type Infer } from '../records/define_record.ts'
import { byFlag } from './schemas.ts'

/** Which parts of a candidate are written in brackets: the property (`[color:red]`), the value, the modifier. */
export const ArbitraryKindSchema = field.oneOf('property', 'value', 'modifier')
export type ArbitraryKind = Infer<typeof ArbitraryKindSchema>

/** The parts of a candidate as Tailwind parses and prints it (the session API's `CandidateSyntax`). */
export const CandidateFormSchema = field.object({
    /** Variant prefixes written in the candidate, outermost first, printed by Tailwind. */
    variants: field.array(field.string()),
    /** The utility without variants and without the important mark. */
    utility: field.string(),
    /** A functional utility's root (`-m` for `-m-4`); `null` for a static one. */
    root: field.nullable(field.string()),
    /** The value after the root as printed (`4`, `red-500`, `[3px]`), when functional. */
    value: field.nullable(field.string()),
    /** The modifier after `/` as printed (`50`, `[0.37]`), when present. */
    modifier: field.nullable(field.string()),
    important: field.boolean(),
    arbitraryKinds: field.array(ArbitraryKindSchema),
})
export type CandidateForm = Infer<typeof CandidateFormSchema>

/**
 * Whether Tailwind parses a candidate, and how it prints it: one printed form for every parse, stable when parsed
 * again (session reference F `validate`). Whether the state emits CSS for it is the `facts` answer's. An invalid
 * answer still carries the bracketed parts of every parse Tailwind returned, their union (`[]` when it parses none):
 * `strict.disableArbitraryLiteral` refuses a class any parse of which is arbitrary (TX1208).
 */
export const CandidateFormAnswerSchema = byFlag(
    'valid',
    field.object({
        valid: field.oneOf(true),
        canonical: field.string(),
        syntax: CandidateFormSchema,
    }),
    field.object({
        valid: field.oneOf(false),
        reason: field.string(),
        arbitraryKinds: field.array(ArbitraryKindSchema),
    })
)
export type CandidateFormAnswer = Infer<typeof CandidateFormAnswerSchema>
