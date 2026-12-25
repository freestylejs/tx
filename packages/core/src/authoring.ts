/**
 * The runtime `tx` value of the `@tailwind-x/core` root. It exists for static analysis and type checking: the build
 * integration compiles every `tx` call away and removes the import. A declaration call (`tx.create`, `tx.style`, …)
 * returns an inert marker; an output call (`tx.props`, `tx.className`, `tx.compose`) and every other compiler-owned
 * value fails closed (TX1003), so untransformed code never runs silently. Browser-safe: no Node import, no catalogue.
 */
import type {
    DefaultTxSchema,
    ProjectEntry,
    ProjectSchema,
    TxEntry,
    TxResolvedProps,
    TxSchema,
} from './types/project.ts'
import type { txInferBrand } from './types/brands.ts'
import type { TxApi, TxCssApi } from './types/api.ts'
import type {
    ProjectStyleNode,
    TxComposableInput,
    TxInferable,
    TxResolvableInput,
} from './types/styles.ts'
import type {
    TxAnimationResource,
    TxCssExpression,
    TxCubicBezierValue,
    TxMemberRef,
    TxRawCandidate,
    TxShadowValue,
    TxStyleHandle,
    TxTokenContract,
    TxTokenSlot,
    TxVariableRef,
    TxVariantKey,
} from './types/values.ts'

/** Diagnostic codes the browser-safe authoring placeholders can throw (kept local so `@tailwind-x/core` never pulls Node-typed model sources). */
type TxAuthoringErrorCode =
    | 'TX1003'
    | 'TX1102'
    | 'TX1107'
    | 'TX1201'
    | 'TX1202'
    | 'TX1203'
    | 'TX1804'

/** A diagnostic in the shape `TxError` carries, so hosts print it like any other. */
interface AuthoringDiagnostic {
    readonly code: TxAuthoringErrorCode
    readonly message: string
    readonly suggestedResolution?: string
    readonly entryId?: string
    readonly candidate?: string
    readonly variantPath?: readonly string[]
}

/** A failure of untransformed authoring code; `name`, `code`, `diagnostic` and `diagnostics` match the model's `TxError`. */
export class TxAuthoringError extends Error {
    readonly code: TxAuthoringErrorCode
    readonly diagnostic: AuthoringDiagnostic
    readonly diagnostics: readonly AuthoringDiagnostic[]

    constructor(
        code: TxAuthoringErrorCode,
        message: string,
        fields: Omit<AuthoringDiagnostic, 'code' | 'message'> = {}
    ) {
        super(`${code}: ${message}`)
        this.name = 'TxError'
        this.code = code
        this.diagnostic = { code, message, ...fields }
        this.diagnostics = [this.diagnostic]
    }
}

function compilerOnly(name: string): never {
    throw new TxAuthoringError(
        'TX1003',
        `${name} is a compiler-owned module-scope marker and must be transformed before runtime use`,
        {
            suggestedResolution:
                "This module was not compiled by tailwind-x. Add it to the entry's `include` patterns in tx.config.ts, and make sure the bundler runs the tailwind-x plugin.",
        }
    )
}

/** Whether a condition segment holds a colon outside brackets, parentheses and quotes: two segments, not one. */
function hasTopLevelColon(value: string): boolean {
    let square = 0
    let round = 0
    let quote: "'" | '"' | null = null
    let escaped = false
    for (const character of value) {
        if (escaped) escaped = false
        else if (character === '\\') escaped = true
        else if (quote) {
            if (character === quote) quote = null
        } else if (character === "'" || character === '"') quote = character
        else if (character === '[') square += 1
        else if (character === ']') square = Math.max(0, square - 1)
        else if (character === '(') round += 1
        else if (character === ')') round = Math.max(0, round - 1)
        else if (character === ':' && square === 0 && round === 0) return true
    }
    return false
}

function markerObject(kind: string, payload: unknown): object {
    return Object.freeze({ __txCompilerMarker: kind, payload })
}

function tokenReferenceTree(
    value: unknown,
    namespace = '',
    path: readonly string[] = []
): unknown {
    if (typeof value !== 'object' || value === null) return value
    if (Reflect.get(value, '__txCompilerMarker') === 'token-slot')
        return markerObject('token-ref', { namespace, path })
    return Object.freeze(
        Object.fromEntries(
            Object.entries(value as Record<string, unknown>).map(
                ([key, child]) => [
                    key,
                    namespace
                        ? tokenReferenceTree(child, namespace, [...path, key])
                        : tokenReferenceTree(child, key, []),
                ]
            )
        )
    )
}

function createAuthoringTx<
    Schema extends TxSchema = DefaultTxSchema,
    EntryId extends TxEntry = TxEntry,
>(entryId: EntryId): TxApi<Schema, EntryId> {
    const entry = String(entryId)
    const css: TxCssApi<Schema, EntryId> = {
        raw: (candidate) => {
            if (candidate.length === 0)
                throw new TxAuthoringError(
                    'TX1201',
                    'tx.css.raw() requires a non-empty utility atom',
                    {
                        entryId: entry,
                        candidate,
                    }
                )
            return markerObject('raw', candidate) as TxRawCandidate<
                typeof candidate,
                EntryId
            >
        },
        cssValue: (strings, ...references) =>
            markerObject('css-expression', {
                strings: [...strings],
                references,
            }) as TxCssExpression<EntryId>,
        shadow: (layers) =>
            markerObject('shadow', [...layers]) as TxShadowValue,
        cubicBezier: (x1, y1, x2, y2) =>
            markerObject('cubic-bezier', [
                x1,
                y1,
                x2,
                y2,
            ]) as TxCubicBezierValue,
        animation: (resource) =>
            markerObject('animation', resource) as TxAnimationResource,
        variable: ((key: string, options: { readonly name: string }) => {
            if (options.name.length === 0)
                throw new TxAuthoringError(
                    'TX1202',
                    'tx.css.variable() requires a non-empty static variable name',
                    {
                        entryId: entry,
                    }
                )
            const ref = markerObject('variable-ref', {
                key,
                name: options.name,
                stableKey: `${entry}:${options.name}:${key}`,
            }) as TxVariableRef<string, EntryId>
            return { ref, set: () => compilerOnly('tx.css.variable().set') }
        }) as TxCssApi<Schema, EntryId>['variable'],
    }
    return {
        create: (sheet) =>
            markerObject('create', sheet) as Readonly<
                Record<string, TxStyleHandle<EntryId>>
            >,
        style: (node) => markerObject('style', node) as TxStyleHandle<EntryId>,
        condition: (segment) => {
            if (segment.length === 0 || hasTopLevelColon(segment))
                throw new TxAuthoringError(
                    'TX1102',
                    'tx.condition() requires exactly one non-empty condition segment',
                    {
                        entryId: entry,
                        variantPath: [segment],
                    }
                )
            if (/\s/u.test(segment)) {
                const suggested = segment.trim().replace(/\s+/gu, '_')
                throw new TxAuthoringError(
                    'TX1107',
                    suggested.length > 0
                        ? `tx.condition("${segment}") contains whitespace, which splits the emitted class token; write "${suggested}" (use _ for a space)`
                        : `tx.condition("${segment}") contains whitespace, which splits the emitted class token; pass a single non-empty variant segment without spaces`,
                    {
                        entryId: entry,
                        variantPath: [segment],
                    }
                )
            }
            return Symbol(`tx.condition:${segment}`) as TxVariantKey<
                typeof segment,
                EntryId
            >
        },
        member: (property, value) => {
            if (property.length === 0)
                throw new TxAuthoringError(
                    'TX1203',
                    'tx.member() requires a directional property name',
                    {
                        entryId: entry,
                    }
                )
            return markerObject('member', { property, value }) as TxMemberRef<
                typeof property,
                typeof value
            >
        },
        css,
        token: (metadata) =>
            markerObject('token-slot', metadata ?? {}) as TxTokenSlot,
        defineTokens: (shape) =>
            tokenReferenceTree(shape) as TxTokenContract<typeof shape, EntryId>,
        createTheme: () => compilerOnly('tx.createTheme'),
        createThemeOverride: () => compilerOnly('tx.createThemeOverride'),
        packageTokens: () => compilerOnly('tx.packageTokens'),
        compose: (
            ..._inputs: readonly TxComposableInput<EntryId>[]
        ): TxStyleHandle<EntryId> => compilerOnly('tx.compose'),
        props: (
            ..._inputs: readonly TxResolvableInput<EntryId>[]
        ): TxResolvedProps => compilerOnly('tx.props'),
        className: (
            ..._inputs: readonly TxComposableInput<EntryId>[]
        ): string => compilerOnly('tx.className'),
        recipe: () => (() => compilerOnly('tx.recipe result')) as never,
        slotRecipe: () => (() => compilerOnly('tx.slotRecipe result')) as never,
        // `as never`, as for the recipes: TypeScript 5.0 cannot represent the contract's return type here (I8 legs).
        defineStyleContract: () =>
            ({
                style: (node: ProjectStyleNode<Schema, EntryId>) =>
                    markerObject('contract.style', node) as never,
            }) as never,
    }
}

/**
 * Project-aware authoring facade. It exists only for static analysis and type checking: every executable call is a
 * marker the compiler consumes or fails closed before untransformed code can run.
 */
export const tx: TxApi<ProjectSchema, ProjectEntry> = createAuthoringTx<
    ProjectSchema,
    ProjectEntry
>('__tx_unprepared__' as unknown as ProjectEntry)

export declare namespace tx {
    /**
     * Infers the public input accepted by a compiler-owned TX artifact. Pass the artifact itself with `typeof`, not a
     * method such as `typeof contract.style`.
     *
     * @example Recipe selections
     * ```ts
     * const button = tx.recipe({ variants: { tone: { primary: style } } })
     * type ButtonVariants = tx.Infer<typeof button>
     * ```
     */
    export type Infer<Artifact extends TxInferable<unknown>> =
        Artifact[typeof txInferBrand]
}
