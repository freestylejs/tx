import { defineRecord, field, type Infer } from '../records/define_record.ts'
import { ThemeExposureSchema } from './theme_surface.ts'

/**
 * An entry's theme projection (tokens-and-themes guide "Generated projection", architecture §4.4): the CSS TX appends to the
 * entry CSS so Tailwind itself knows the tokens. Two halves, because they invalidate differently:
 * - `tailwind`: what Tailwind's knowledge reads: the `@theme inline` bridges (value-free), the build-static and
 *   resource `@theme` values, their `@keyframes`, and the dark variant. A change reloads the state (Level 2).
 * - `values`: the mode and override rules that set the backing variables. A change re-derives nothing: Tailwind
 *   compiles the composed CSS again for its output (architecture §4.5 "token value changed").
 * A tokenless entry has the empty projection (architecture §4.4).
 */

export const ThemeModeSchema = field.oneOf('light', 'dark', 'system')
export type ThemeMode = Infer<typeof ThemeModeSchema>

/** One projected token: where it is declared, and the theme variable Tailwind knows it by. */
export const ProjectedTokenSchema = field.object({
    /** The Token Contract: `<module relative to the project root, '/'-separated>#<const name>`. */
    contract: field.string(),
    /** The namespace group as written (`color`) and the leaf path below it, joined by `.` (`palette.brand.500`). */
    group: field.string(),
    path: field.string(),
    /** The theme namespace (`--color`) and the name after it (`palette-brand-500`): `--color-palette-brand-500`. */
    namespace: field.string(),
    name: field.string(),
    exposure: ThemeExposureSchema,
})
export type ProjectedToken = Infer<typeof ProjectedTokenSchema>

export const ThemeProjection = defineRecord('tx-theme-projection', {
    tailwind: field.string(),
    values: field.string(),
    /** Every projected token, by namespace then name in UTF-8 order. */
    tokens: field.array(ProjectedTokenSchema),
    /** The root family's default mode; `null` for a tokenless entry. */
    defaultMode: field.nullable(ThemeModeSchema),
})
export type ThemeProjection = Infer<typeof ThemeProjection.schema>

/** The projection of an entry without a Token Contract: nothing is appended, `dark:` stays Tailwind's own. */
export const EMPTY_THEME_PROJECTION: ThemeProjection = Object.freeze({
    tailwind: '',
    values: '',
    tokens: [],
    defaultMode: null,
})
