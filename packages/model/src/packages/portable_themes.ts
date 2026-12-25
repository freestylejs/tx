import { field, type Infer, type Schema } from '../records/define_record.ts'
import { PACKAGE_IDENTITY_FIELDS } from './package_abi.ts'

/**
 * A library's own Token Contracts and Theme Families in portable form (library reference): the
 * frontend's token-reader and theme-values IR with every range dropped and every static reference resolved to a token
 * path of its own contract. No entry id, no absolute path, no resolved CSS: the consumer reads them against its own
 * theme surface, exactly as it reads its own (`tokens-<h24>.txm` and `themes-<h24>.txm`, one per declaring module).
 */

/** A schema defined in terms of itself (a nested tree), resolved when first parsed. */
function recursive<T>(expected: string, get: () => Schema<T>): Schema<T> {
    return { expected, parse: (value, path) => get().parse(value, path) }
}

/** `tx.token()`; `override` is `true` for `tx.token({ override: "tailwind-default" })`. */
export interface PortableTokenLeaf {
    readonly kind: 'token'
    readonly override: boolean
}

/** A group of a token tree: named groups and leaves, in source order. */
export interface PortableTokenGroup {
    readonly kind: 'group'
    readonly entries: readonly {
        readonly name: string
        readonly value: PortableTokenGroup | PortableTokenLeaf
    }[]
}

const TokenNodeSchema: Schema<PortableTokenGroup | PortableTokenLeaf> =
    recursive('a token group or leaf', () =>
        field.variant('kind', {
            group: TokenGroupSchema,
            token: field.object({
                kind: field.oneOf('token'),
                override: field.boolean(),
            }),
        })
    )

const TokenGroupSchema: Schema<PortableTokenGroup> = field.object({
    kind: field.oneOf('group'),
    entries: field.array(
        field.object({ name: field.string(), value: TokenNodeSchema })
    ),
})

/** A Token Contract: `<module>#<export>` (project-relative, `/`-separated) and its namespace groups. */
export const PortableTokenContractSchema = field.object({
    id: field.string(),
    groups: TokenGroupSchema,
})
export type PortableTokenContract = Infer<typeof PortableTokenContractSchema>

const KeyframeStepSchema = field.object({
    selector: field.string(),
    declarations: field.array(
        field.object({ property: field.string(), value: field.string() })
    ),
})

/** A theme leaf's value as authored; a `token` path is group first, in the family's own contract. */
export type PortableThemeScalar =
    | { readonly kind: 'literal'; readonly value: string | number }
    | { readonly kind: 'token'; readonly path: readonly string[] }
    | {
          readonly kind: 'native'
          readonly namespace: string
          readonly name: string
      }
    | {
          readonly kind: 'cssValue'
          readonly quasis: readonly string[]
          readonly refs: readonly PortableThemeScalar[]
      }
    | { readonly kind: 'shadow'; readonly layers: readonly string[] }
    | { readonly kind: 'cubicBezier'; readonly args: readonly number[] }
    | { readonly kind: 'family'; readonly fonts: readonly string[] }
    | {
          readonly kind: 'animation'
          readonly value: string
          readonly keyframes: readonly Infer<typeof KeyframeStepSchema>[]
      }

const LITERAL: Schema<string | number> = {
    expected: 'a string or a finite number',
    parse(value, path) {
        return typeof value === 'string'
            ? value
            : field.number().parse(value, path)
    },
}

const ScalarSchema: Schema<PortableThemeScalar> = recursive(
    'a theme scalar',
    () =>
        field.variant('kind', {
            literal: field.object({
                kind: field.oneOf('literal'),
                value: LITERAL,
            }),
            token: field.object({
                kind: field.oneOf('token'),
                path: field.array(field.string()),
            }),
            native: field.object({
                kind: field.oneOf('native'),
                namespace: field.string(),
                name: field.string(),
            }),
            cssValue: field.object({
                kind: field.oneOf('cssValue'),
                quasis: field.array(field.string()),
                refs: field.array(ScalarSchema),
            }),
            shadow: field.object({
                kind: field.oneOf('shadow'),
                layers: field.array(field.string()),
            }),
            cubicBezier: field.object({
                kind: field.oneOf('cubicBezier'),
                args: field.array(field.number()),
            }),
            family: field.object({
                kind: field.oneOf('family'),
                fonts: field.array(field.string()),
            }),
            animation: field.object({
                kind: field.oneOf('animation'),
                value: field.string(),
                keyframes: field.array(KeyframeStepSchema),
            }),
        })
)

/** A theme values object or one of its groups: its entries in source order. */
export interface PortableThemeValues {
    readonly kind: 'values'
    readonly entries: readonly {
        readonly name: string
        readonly value: PortableThemeValue
    }[]
}

/** A leaf's scalar, a `[light, dark]` pair, or a nested group. */
export type PortableThemeValue =
    | PortableThemeScalar
    | {
          readonly kind: 'pair'
          readonly light: PortableThemeScalar
          readonly dark: PortableThemeScalar
      }
    | PortableThemeValues

const ValueSchema: Schema<PortableThemeValue> = recursive(
    'a theme value',
    () => ({
        expected: 'a theme value',
        parse(value, path) {
            const kind =
                typeof value === 'object' && value !== null
                    ? (value as { kind?: unknown }).kind
                    : undefined
            if (kind === 'values') return ValuesSchema.parse(value, path)
            if (kind === 'pair')
                return field
                    .object({
                        kind: field.oneOf('pair'),
                        light: ScalarSchema,
                        dark: ScalarSchema,
                    })
                    .parse(value, path)
            return ScalarSchema.parse(value, path)
        },
    })
)

const ValuesSchema: Schema<PortableThemeValues> = field.object({
    kind: field.oneOf('values'),
    entries: field.array(
        field.object({ name: field.string(), value: ValueSchema })
    ),
})

/**
 * A Theme Family: its `<module>#<export>`, the id of one of this package's own contracts, whether it is the
 * producer's root (after its root election), its default mode and its authored values. Theme Overrides are not shipped.
 */
export const PortableThemeFamilySchema = field.object({
    id: field.string(),
    contract: field.string(),
    producerRoot: field.boolean(),
    defaultMode: field.oneOf('light', 'dark', 'system'),
    values: ValuesSchema,
})
export type PortableThemeFamily = Infer<typeof PortableThemeFamilySchema>

/** `tokens-<h24>.txm`: one module's Token Contracts, sorted by id. */
export const PackageTokensSchema = field.object({
    ...PACKAGE_IDENTITY_FIELDS,
    contracts: field.array(PortableTokenContractSchema),
})
export type PackageTokens = Infer<typeof PackageTokensSchema>

/** `themes-<h24>.txm`: one module's Theme Families, sorted by id. */
export const PackageThemesSchema = field.object({
    ...PACKAGE_IDENTITY_FIELDS,
    families: field.array(PortableThemeFamilySchema),
})
export type PackageThemes = Infer<typeof PackageThemesSchema>

/** One declaring module's portable definitions: its project-relative id, contracts and families, each sorted by id. */
export interface PortableThemeModule {
    readonly moduleId: string
    readonly contracts: readonly PortableTokenContract[]
    readonly families: readonly PortableThemeFamily[]
}

/** A committed entry's portable definitions (`PackageSource.themes`), by module in UTF-8 order. */
export interface PortableThemes {
    readonly modules: readonly PortableThemeModule[]
}
