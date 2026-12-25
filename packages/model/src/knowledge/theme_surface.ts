import { defineRecord, field, type Infer } from '../records/define_record.ts'
import { compareUtf8 } from '../text/utf8.ts'
import type { RootNamespaceRecord, ThemeOption } from './evidence.ts'
import { tokenCandidate } from './token_roots.ts'

/**
 * What a Token Contract may name in a state (tokens-and-themes guide, architecture §4.4), read from Tailwind's own evidence:
 * the theme namespaces its utility roots request and its variants resolve in, how a token of each is projected, and
 * the theme keys Tailwind's own theme declares. The compiler builds the theme projection from it before the state that
 * holds the projection is loaded, and typegen renders the same surface (I8).
 */

/**
 * How a namespace's tokens are projected:
 * - `runtime`: a value-free `@theme inline` bridge to an entry-scoped backing variable, set per mode;
 * - `build-static`: a value Tailwind writes into an at-rule or selector (a variant resolves in it), so a plain `@theme`
 *   value with no modes;
 * - `resource`: an `animation` root's namespace, whose value names keyframes Tailwind must see, so a plain `@theme`
 *   value with its `@keyframes` and no modes.
 */
export const ThemeExposureSchema = field.oneOf(
    'runtime',
    'build-static',
    'resource'
)
export type ThemeExposure = Infer<typeof ThemeExposureSchema>

export const ThemeNamespaceSchema = field.object({
    /** `--color`. */
    namespace: field.string(),
    exposure: ThemeExposureSchema,
    /**
     * The keys of the classes the namespace makes (`--color` → `backgroundColor`, `color`, …, never `fontSize`), in
     * UTF-8 order: what a token's value must be is read from them (TX1261), never from a table of namespace names.
     */
    keys: field.array(field.string()),
})
export type ThemeNamespace = Infer<typeof ThemeNamespaceSchema>

export const ThemeSurface = defineRecord('tx-theme-surface', {
    /** The theme prefix (`tw`), `null` without one. */
    prefix: field.nullable(field.string()),
    /** Every namespace a root requests (values or modifiers) or a variant resolves in, in UTF-8 order. */
    namespaces: field.array(ThemeNamespaceSchema),
    /** Every theme key `@theme default` declares (Tailwind's own theme), in UTF-8 order. */
    defaults: field.array(field.string()),
    /** The same default entries' CSS values, before projection; keys are canonical even under a prefix. */
    defaultValues: field.dictionary(field.string()),
})
export type ThemeSurface = Infer<typeof ThemeSurface.schema>

/** What `themeSurface` reads: records of one state's knowledge. */
export interface ThemeSurfaceInput {
    readonly prefix: string | null
    readonly namespaces: readonly RootNamespaceRecord[]
    /** Every namespace a variant's compile resolves a value in (`--breakpoint` for `md`, `--container` for `@md`). */
    readonly variantNamespaces: Iterable<string>
    /** `keyRoots` of the state: the roots of the `animation` key make resources. */
    readonly keyRoots: ReadonlyMap<string, readonly string[]>
    /** Every class of the state (theme prefix included) and its key, `null` for a class without a fact. */
    readonly classKeys: ReadonlyMap<string, string | null>
    readonly theme: readonly {
        readonly key: string
        readonly value: string
        readonly options: readonly ThemeOption[]
    }[]
}

/**
 * The surface of a state. Exposure: a namespace a variant resolves in is build-static, else an `animation` root's is a
 * resource, else runtime. Keys: those of the classes `<root>-<name>` for the namespace's own theme names; a namespace
 * with no names yet (`--spacing` is one multiplier) takes the key of a root whose classes all have one key.
 */
export function themeSurface(input: ThemeSurfaceInput): ThemeSurface {
    const keysOfRoot = new Map<string, string[]>()
    for (const [key, roots] of input.keyRoots)
        for (const root of roots) {
            const keys = keysOfRoot.get(root)
            if (keys) keys.push(key)
            else keysOfRoot.set(root, [key])
        }
    // Tailwind's theme.entries() prefixes keys but not the CSS values or namespace requests.
    const canonical = (key: string): string => {
        const lead = input.prefix === null ? null : `--${input.prefix}-`
        return lead !== null && key.startsWith(lead)
            ? `--${key.slice(lead.length)}`
            : key
    }
    const themeKeys = input.theme.map((entry) => canonical(entry.key))
    const defaults = input.theme
        .filter((entry) => entry.options.includes('default'))
        .map((entry) => [canonical(entry.key), entry.value] as const)
        .sort(([left], [right]) => compareUtf8(left, right))
    const animation = new Set(input.keyRoots.get('animation') ?? [])
    const exposure = new Map<string, ThemeExposure>()
    const keys = new Map<string, Set<string>>()
    const names = new Map<string, readonly string[]>()
    const namesOf = (namespace: string): readonly string[] => {
        let found = names.get(namespace)
        if (found === undefined) {
            found = namespaceNames(themeKeys, namespace)
            names.set(namespace, found)
        }
        return found
    }
    for (const record of input.namespaces)
        for (const group of record.groups) {
            for (const namespace of group.values) {
                let found = keys.get(namespace)
                if (!found) keys.set(namespace, (found = new Set()))
                for (const key of classKeys(
                    input,
                    record.root,
                    namesOf(namespace),
                    keysOfRoot
                ))
                    found.add(key)
                if (animation.has(record.root))
                    exposure.set(namespace, 'resource')
                else if (!exposure.has(namespace))
                    exposure.set(namespace, 'runtime')
            }
            for (const namespace of group.modifiers)
                if (!exposure.has(namespace)) exposure.set(namespace, 'runtime')
        }
    for (const namespace of input.variantNamespaces)
        exposure.set(namespace, 'build-static')
    return {
        prefix: input.prefix,
        namespaces: [...exposure]
            .sort(([left], [right]) => compareUtf8(left, right))
            .map(([namespace, kind]) => ({
                namespace,
                exposure: kind,
                keys: [...(keys.get(namespace) ?? [])].sort(compareUtf8),
            })),
        defaults: defaults.map(([key]) => key),
        defaultValues: Object.fromEntries(defaults),
    }
}

/** The names a namespace's theme keys give (`--color-red-500` → `red-500`); companions (`--text-sm--line-height`) aside. */
function namespaceNames(
    themeKeys: readonly string[],
    namespace: string
): string[] {
    const lead = `${namespace}-`
    const out: string[] = []
    for (const key of themeKeys) {
        if (!key.startsWith(lead)) continue
        const name = key.slice(lead.length)
        if (name.length > 0 && !name.includes('--')) out.push(name)
    }
    return out
}

/** The keys of the classes `root` makes from a namespace's names, or a single-key root's key when it has no names. */
function classKeys(
    input: ThemeSurfaceInput,
    root: string,
    names: readonly string[],
    keysOfRoot: ReadonlyMap<string, readonly string[]>
): Iterable<string> {
    if (names.length === 0) {
        const own = keysOfRoot.get(root) ?? []
        return own.length === 1 ? own : []
    }
    const out = new Set<string>()
    for (const name of names) {
        const key = input.classKeys.get(
            tokenCandidate(input.prefix, root, name)
        )
        if (key !== undefined && key !== null) out.add(key)
    }
    return out
}
