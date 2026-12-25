import { ThemeSurface } from '../knowledge/theme_surface.ts'
import { defineRecord, field, type Infer } from '../records/define_record.ts'
import { FactAnswerSchema } from './class_fact_record.ts'
import { LevelTwoResultSchema } from './protocol.ts'

/**
 * What a stored build reads instead of deriving (architecture §7). The session keeps these records itself; the user-code
 * host builds its own knowledge only when a build needs a fact none of them holds.
 */

/**
 * Level 1's head: its theme surface, under the key of the Level 1 record (`LevelOneRecord`). The theme pass reads the
 * surface before any project state holds a projection, so a stored build reads this record instead of 31.5 MB of
 * Level 1.
 */
export const LevelOneHead = defineRecord('tx-level-one-head', {
    surface: ThemeSurface.schema,
})
export type LevelOneHead = Infer<typeof LevelOneHead.schema>

/**
 * Level 2 of one loaded state: the host's `level2` reply. Keyed by Level 1's key digest, the entry stylesheet, every
 * read of the load outside the Tailwind package, and the projection's Tailwind half: the values half never
 * changes Level 2.
 */
export const LevelTwoRecord = defineRecord('tx-level-two', {
    reply: LevelTwoResultSchema,
})
export type LevelTwoRecord = Infer<typeof LevelTwoRecord.schema>

/** The positions of one bundle's classes, as the host's `facts` reply gives them (`FactsResultSchema.orders`). */
export const StoredOrderSchema = field.object({
    bundle: field.array(field.string()),
    positions: field.array(field.nullable(field.string())),
})
export type StoredOrder = Infer<typeof StoredOrderSchema>

/**
 * The facts a state's builds have asked for, under the key of its `LevelTwoRecord`: a stored build answers its candidates
 * and bundles from them, and asks the host only for what they lack. A record of its own, so a new class rewrites this
 * record and not the Level 2 reply.
 */
export const LevelTwoFacts = defineRecord('tx-level-two-facts', {
    /** The summary digest the facts were answered under: a record of another knowledge is a miss. */
    digest: field.string(),
    answers: field.dictionary(FactAnswerSchema),
    /** In the order they were asked. */
    orders: field.array(StoredOrderSchema),
})
export type LevelTwoFacts = Infer<typeof LevelTwoFacts.schema>
