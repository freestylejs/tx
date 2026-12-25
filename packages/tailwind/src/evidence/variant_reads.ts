/**
 * What each variant of a state takes: the theme namespaces it resolves values in, and the segments a class can be
 * written under it.
 *
 * A token of such a namespace becomes a value Tailwind writes into an at-rule or a selector, so it is projected
 * build-static (`themeSurface`). Measured on 4.0.0 and 4.3.3: `--breakpoint` (`md`, `max-sm`, `min-sm`) and
 * `--container` (`@min-3xs`, `@max-3xs`); on 4.3.5 a static breakpoint (`md`) reads nothing when it compiles, and
 * `max-sm`, `min-sm` still record `--breakpoint`.
 *
 * Each variant TX can probe is compiled on an arbitrary property (`md:[color:red]`), which reads nothing of the theme
 * itself, with the theme's `resolve*`, `namespace` and `keysInNamespaces` observed. A static breakpoint bakes its value
 * at registration, but its functional siblings resolve in the same namespace on each compile, so the namespace is still
 * recorded. Tailwind caches a variant's resolution per design system: probe a design system no variant has compiled in
 * yet.
 *
 * Tailwind's suggested values are a completion list: some take no class (`group-not`), and a release can leave out
 * values the variant takes (4.0.0 suggests no `@sm`). So the segments are proposals, the suggested values and the theme
 * keys of the variant's namespaces, and each is kept when a class under it compiles to CSS.
 */
import type { VariantRecord } from '@tailwind-x/model'
import type { TwDesignSystem } from '../child/design_system.ts'
import { interpose, namespaceList } from './interpose.ts'
import { themeValues, type VariantShape, variantsOf } from './state_records.ts'

/** The lookups whose namespace argument is recorded, and that argument's position. */
const OBSERVED: readonly (readonly [method: string, argument: number])[] = [
    ['resolve', 1],
    ['resolveValue', 1],
    ['resolveWith', 1],
    ['namespace', 0],
    ['keysInNamespaces', 0],
]

/** A probe that compiles under every variant and reads no theme value of its own. */
const PROBE_UTILITY = '[color:red]'

/** A value no theme defines: the namespaces a functional variant looks it up in are the variant's own. */
const SENTINEL = 'tx-no-such-value'

/** The state's variants with the namespaces each one's compile resolves in and the segments it takes. */
export function variantRecords(ds: TwDesignSystem): VariantRecord[] {
    const probe = new VariantProbe(ds)
    // Every variant's reads before any segment compiles: a segment's compile is cached and reads nothing again.
    const read = variantsOf(ds).map((shape) => ({
        shape,
        themeNamespaces: probe.namespacesOf(shape),
    }))
    return read.map(({ shape, themeNamespaces }) => ({
        name: shape.name,
        kind: shape.kind,
        order: shape.order,
        segments: probe.segmentsOf(shape, themeNamespaces),
        themeNamespaces,
    }))
}

class VariantProbe {
    readonly #ds: TwDesignSystem
    readonly #prefix: string

    constructor(ds: TwDesignSystem) {
        this.#ds = ds
        this.#prefix = ds.theme.prefix ? `${ds.theme.prefix}:` : ''
    }

    namespacesOf(shape: VariantShape): string[] {
        const seen = new Set<string>()
        const theme = this.#ds.theme
        const restore = OBSERVED.filter(
            ([method]) => typeof Reflect.get(theme, method) === 'function'
        ).map(([method, argument]) =>
            interpose(theme, method, (args) => {
                for (const namespace of namespaceList(args[argument]))
                    seen.add(namespace)
            })
        )
        try {
            for (const segment of probesOf(shape)) this.#emits(segment)
        } finally {
            for (const undo of restore.toReversed()) undo()
        }
        return [...seen]
    }

    segmentsOf(
        shape: VariantShape,
        themeNamespaces: readonly string[]
    ): string[] {
        return this.#valuesOf(shape, themeNamespaces).flatMap((value) => {
            const taken = spellingsOf(shape, value).find((segment) =>
                this.#emits(segment)
            )
            return taken === undefined ? [] : [taken]
        })
    }

    /** The values to try; `null` is the variant's bare name. */
    #valuesOf(
        shape: VariantShape,
        themeNamespaces: readonly string[]
    ): readonly (string | null)[] {
        if (shape.kind === 'static') return [null]
        if (shape.kind === 'arbitrary') return []
        const values = new Set(shape.values)
        if (shape.kind === 'functional')
            for (const value of themeValues(this.#ds, themeNamespaces))
                values.add(value)
        return [...values]
    }

    /** Whether a class under `segment` compiles to CSS. */
    #emits(segment: string): boolean {
        try {
            for (const candidate of this.#ds.parseCandidate(
                `${this.#prefix}${segment}:${PROBE_UTILITY}`
            ))
                if (this.#ds.compileAstNodes(candidate).length > 0) return true
            return false
        } catch {
            // A project variant whose own code throws takes nothing TX can see; its uses fail where they compile.
            return false
        }
    }
}

/**
 * How a class may write a variant with a value (`max-lg`, `@sm`), in the order to try. Tailwind says whether a dash
 * joins them for a variant it suggests values of; for one it suggests none of (`@` on 4.0.0), only a compile shows it.
 */
function spellingsOf(
    shape: VariantShape,
    value: string | null
): readonly string[] {
    if (value === null) return [shape.name]
    const dashed = `${shape.name}-${value}`
    const joined = `${shape.name}${value}`
    if (shape.values.length === 0) return [joined, dashed]
    return [shape.hasDash ? dashed : joined]
}

/** The segments whose compiles show a variant's reads: a static name, or a functional one with a known and an unknown value. */
function probesOf(shape: VariantShape): readonly string[] {
    if (shape.kind === 'static') return spellingsOf(shape, null)
    if (shape.kind !== 'functional') return []
    return [...shape.values.slice(0, 1), SENTINEL].flatMap((value) =>
        spellingsOf(shape, value)
    )
}
