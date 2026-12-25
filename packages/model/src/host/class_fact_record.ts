import {
    CLASS_NARROWABLE,
    CLASS_NARROWER,
    CLASS_UNCERTIFIED,
} from '../keys/cells.ts'
import type { ClassFact } from '../knowledge/class_facts.ts'
import {
    field,
    type Infer,
    RecordDecodeError,
    type Schema,
} from '../records/define_record.ts'
import { byFlag } from './schemas.ts'

const CLASS_FLAG_MASK = CLASS_NARROWER | CLASS_NARROWABLE | CLASS_UNCERTIFIED

/**
 * Class facts and used classes as records (architecture §10.1, §10.2): the shape a host `facts` reply carries. The schema
 * mirrors `ClassFact` field for field; `model` alone constructs the values (I6).
 */

export const AuthoringKeySchema = field.variant('kind', {
    key: field.object({ kind: field.oneOf('key'), key: field.string() }),
    utilities: field.object({
        kind: field.oneOf('utilities'),
        reason: field.oneOf('marker', 'no-property'),
    }),
})

export const FactDeclarationSchema = field.object({
    property: field.string(),
    value: field.string(),
    important: field.boolean(),
    target: field.string(),
    condition: field.string(),
    link: field.boolean(),
    cells: field.array(field.string()),
    readers: field.array(field.string()),
})

export const FactOmissionSchema = field.object({
    property: field.string(),
    value: field.string(),
    important: field.boolean(),
    reason: field.oneOf('certified-default', 'unread-custom-property'),
})

export const TargetCellsSchema = field.object({
    target: field.string(),
    cells: field.array(field.string()),
})

export const ClassFactSchema: Schema<ClassFact> = field.object({
    candidate: field.string(),
    key: AuthoringKeySchema,
    important: field.nullable(field.boolean()),
    target: field.string(),
    properties: field.array(field.string()),
    declarations: field.array(FactDeclarationSchema),
    omitted: field.array(FactOmissionSchema),
    cells: field.array(TargetCellsSchema),
    variables: field.array(field.string()),
})

const FLAGS: Schema<number> = {
    expected:
        'narrowing flags (CLASS_NARROWER | CLASS_NARROWABLE | CLASS_UNCERTIFIED)',
    parse(value, path) {
        const flags = field.integer().parse(value, path)
        if (flags < 0 || (flags & ~CLASS_FLAG_MASK) !== 0)
            throw new RecordDecodeError(path, this.expected, value)
        return flags
    },
}

/** A candidate as written, with its variants, its base utility, its class fact and its narrowing flags. */
export const UsedClassSchema = field.object({
    /** As written: `md:hover:bg-red-50`, `p-4!`. */
    candidate: field.string(),
    /** Outermost first, as Tailwind parses them (`['md', 'hover']`). */
    variants: field.array(field.string()),
    /** The utility without variants and without the important mark, as Tailwind prints it. */
    base: field.string(),
    /** Effective priority of the entire emitted candidate; null is uncertified. */
    important: field.nullable(field.boolean()),
    fact: ClassFactSchema,
    /** Narrowing proof flags; emitted priority is `important`. */
    flags: FLAGS,
    /**
     * When the base styles the element, the selector of another element the candidate's variants put its CSS on, read
     * from Tailwind's own compile of the whole candidate (`placeholder:` → `&::placeholder`, `*:` → `:is(& > *)`); a
     * selector without `&` applies globally. `null` when the variants keep the element (`hover:`, `md:`, `[.dark_&]:`).
     */
    variantTarget: field.nullable(field.string()),
})
export type UsedClass = Infer<typeof UsedClassSchema>

/** A class that compiles, in the spelling of the class it stands in for, and the authoring key it belongs to. */
export const NearestClassSchema = field.object({
    candidate: field.string(),
    key: field.string(),
})
export type NearestClass = Infer<typeof NearestClassSchema>

/**
 * The answer for one candidate: its used class, or why Tailwind does not take it. `unavailable`: Tailwind parses it
 * but the state emits no CSS for it (TX1202); otherwise it is no utility (TX1201).
 */
export const FactAnswerSchema = byFlag(
    'ok',
    field.object({
        ok: field.oneOf(true),
        used: UsedClassSchema,
        /**
         * The base is a finite spelling (no modifier, nothing in brackets, not a number, fraction or percentage) that
         * the state's catalogue does not list, so no generated type holds it (TX1214).
         */
        unlisted: field.boolean(),
    }),
    field.object({
        ok: field.oneOf(false),
        reason: field.string(),
        unavailable: field.boolean(),
        /** The classes nearest to an unavailable one, at most one per key, the nearest of all first. */
        nearest: field.array(NearestClassSchema),
    })
)
export type FactAnswer = Infer<typeof FactAnswerSchema>
