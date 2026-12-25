import { hashObject } from '../hash.ts'
import { TX_CSS_PROPERTIES } from './css_properties.ts'
import { PROPERTY_TWINS, TX_DIRECTION_GROUPS } from './properties.ts'
import { CSS_WRITE_SHORTHANDS, TX_SHORTHANDS } from './shorthands.ts'

/** Digest of the key model's tables: part of every knowledge key. */
export const TX_KEY_MODEL_DIGEST = hashObject({
    groups: TX_DIRECTION_GROUPS,
    properties: TX_CSS_PROPERTIES,
    twins: PROPERTY_TWINS,
    shorthands: TX_SHORTHANDS,
    writes: CSS_WRITE_SHORTHANDS,
    cells: 'physical-links-per-mode',
    subjects: 'canonical-legacy-pseudo-elements',
    certification: 'unconditional-root-rank',
})
