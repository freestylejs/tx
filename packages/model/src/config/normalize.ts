/**
 * `normalizeConfig`: the evaluated default export of `tx.config.ts` in, a complete `TxConfig` out. Every problem is
 * reported at once (one `TxError` over TX0001 diagnostics in traversal order); a config that passes is normalized
 * without further failure. Normalizing a normalized config returns an equal config.
 */
import { stableExactUnion } from '../text/utf8.ts'
import { ConfigSchema } from './config_schema.ts'
import { ConfigProblems, isPlainObject } from './schema.ts'
import type {
    TxConfig,
    TxEntryConfig,
    TxEntryInput,
    TxProjectConfig,
    TxSharedConfig,
    TxStrictConfig,
} from './types.ts'

type Shared = Omit<TxSharedConfig, 'presets'> & TxProjectConfig
type Mutable = Record<string, unknown>

export class ConfigNormalizer {
    readonly #schema = new ConfigSchema()

    normalize(raw: unknown): TxConfig {
        const problems = new ConfigProblems()
        this.#schema.check(raw, problems)
        problems.throwIfAny()
        const input = raw as TxSharedConfig & TxProjectConfig & Mutable
        const {
            presets,
            defaultEntry,
            entries,
            package: targets,
            ...explicit
        } = input
        let shared: Shared = {}
        for (const preset of presets ?? []) shared = merge(shared, preset)
        shared = merge(shared, explicit as TxSharedConfig)
        const packages = shared.packages ?? []
        if (targets !== undefined)
            shared = { ...shared, package: { ...targets } }
        const map = entries as Readonly<Record<string, TxEntryInput>>
        const ids = Object.keys(map)
        return {
            ...shared,
            defaultEntry:
                typeof defaultEntry === 'string' ? defaultEntry : ids[0]!,
            entries: Object.fromEntries(
                ids.map((id) => [id, normalizeEntry(id, map[id]!, packages)])
            ),
        }
    }
}

/** `override` applied over `current`: its presets first, depth-first, then its own values. */
function merge(current: Shared, override: TxSharedConfig): Shared {
    let next: Mutable = { ...current }
    for (const preset of override.presets ?? [])
        next = merge(next, preset) as Mutable
    for (const [key, value] of Object.entries(override)) {
        if (value === undefined || key === 'presets') continue
        const existing = next[key]
        if (key === 'packages')
            next[key] = stableExactUnion(
                (existing as readonly string[] | undefined) ?? [],
                value as readonly string[]
            )
        else if (key === 'strict')
            next[key] = mergeStrict(
                existing as Shared['strict'],
                value as boolean | TxStrictConfig
            )
        else if (isPlainObject(existing) && isPlainObject(value))
            next[key] = { ...existing, ...value }
        else next[key] = value
    }
    return next as Shared
}

/** A boolean replaces; two objects merge member by member. */
function mergeStrict(
    existing: Shared['strict'],
    value: boolean | TxStrictConfig
): boolean | TxStrictConfig {
    return typeof value === 'object' && typeof existing === 'object'
        ? { ...existing, ...value }
        : value
}

function normalizeEntry(
    id: string,
    entry: TxEntryInput,
    shared: readonly string[]
): TxEntryConfig {
    return {
        css: entry.css,
        include: [...entry.include],
        ...(entry.exclude === undefined ? {} : { exclude: [...entry.exclude] }),
        packages: stableExactUnion(shared, entry.packages ?? []),
        ...(entry.cssCandidates === undefined
            ? {}
            : { cssCandidates: [...entry.cssCandidates] }),
        ...(entry.tailwindAutoSource === undefined
            ? {}
            : { tailwindAutoSource: entry.tailwindAutoSource }),
        output: entry.output ?? `dist/${id}.css`,
        ...(entry.theme === undefined ? {} : { theme: entry.theme }),
    }
}

const normalizer = new ConfigNormalizer()

/** The normalized config, or a `TxError` listing every TX0001 problem of `raw`. */
export function normalizeConfig(raw: unknown): TxConfig {
    return normalizer.normalize(raw)
}
