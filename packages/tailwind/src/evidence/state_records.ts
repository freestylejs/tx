/**
 * The records of a loaded state that need no class compile: candidate parses, variants, theme entries, namespace
 * requests and utility registrations (architecture §4.1).
 */
import {
    type CandidateRecord,
    compareUtf8,
    type NamespaceGroupRecord,
    type RootNamespaceRecord,
    type ThemeEntryRecord,
    type ThemeOption,
    type UtilityRecord,
    type VariantRecord,
} from '@tailwind-x/model'
import type {
    TwCandidate,
    TwDesignSystem,
    TwNamedOrArbitrary,
} from '../child/design_system.ts'
import { IncompleteEvidenceError } from './class_ast.ts'
import { interpose, namespaceList } from './interpose.ts'
import { ThemeReadCapture } from './theme_reads.ts'

/** Tailwind's `ThemeOptions` bits that are part of an entry's meaning; `USED` (16) is compile bookkeeping. */
const THEME_OPTION_BITS: readonly (readonly [number, ThemeOption])[] = [
    [1, 'inline'],
    [2, 'reference'],
    [4, 'default'],
    [8, 'static'],
]
const THEME_USED_BIT = 16

export function candidateRecord(
    candidate: TwCandidate,
    name: string
): CandidateRecord {
    const kind = candidate.kind
    if (kind !== 'static' && kind !== 'functional' && kind !== 'arbitrary')
        throw new IncompleteEvidenceError(
            `${name}: unknown candidate kind ${String(kind)}`
        )
    const root =
        (kind === 'arbitrary' ? candidate.property : candidate.root) ?? ''
    return {
        kind,
        root,
        hasValue:
            kind === 'functional'
                ? candidate.value !== null && candidate.value !== undefined
                : kind === 'arbitrary',
        modifier: modifierText(candidate.modifier),
        important: candidate.important === true,
        negative:
            (candidate as { negative?: unknown }).negative === true ||
            (kind !== 'arbitrary' && root.startsWith('-')),
    }
}

function modifierText(
    modifier: TwNamedOrArbitrary | null | undefined
): string | null {
    if (modifier === null || modifier === undefined) return null
    return modifier.kind === 'arbitrary'
        ? `[${modifier.value}]`
        : modifier.value
}

/**
 * Whether prediction has what it needs on this release: per-class theme reads (`ThemeReadCapture.supported`) and
 * per-utility registration counts (`utilities.get`). `false` makes every project class recompile.
 */
export function isPredictable(ds: TwDesignSystem): boolean {
    return (
        new ThemeReadCapture(ds).supported &&
        typeof ds.utilities.get === 'function'
    )
}

/** Every utility name (static and functional keys), in UTF-8 order, with its registration count. */
export function utilitiesOf(ds: TwDesignSystem): UtilityRecord[] {
    const get = ds.utilities.get
    if (typeof get !== 'function') return []
    const names = new Set([
        ...ds.utilities.keys('static'),
        ...ds.utilities.keys('functional'),
    ])
    return [...names].sort(compareUtf8).map((name) => ({
        name,
        registrations: Reflect.apply(get, ds.utilities, [name])?.length ?? 0,
    }))
}

const VARIANT_KINDS = new Set(['static', 'functional', 'compound', 'arbitrary'])

/** A variant as Tailwind registers and suggests it, before anything compiles it (`variant_reads.ts`). */
export interface VariantShape extends Pick<
    VariantRecord,
    'name' | 'kind' | 'order'
> {
    /** The values Tailwind suggests. */
    readonly values: readonly string[]
    readonly hasDash: boolean
}

export function variantsOf(ds: TwDesignSystem): VariantShape[] {
    return ds.getVariants().map((variant) => {
        const entry = ds.variants.variants.get(variant.name)
        if (entry === undefined || !VARIANT_KINDS.has(entry.kind))
            throw new IncompleteEvidenceError(
                `variant ${variant.name} has no registry entry of a known kind`
            )
        return {
            name: variant.name,
            kind: entry.kind as VariantRecord['kind'],
            order: entry.order,
            values: [...variant.values],
            hasDash: variant.hasDash,
        }
    })
}

export function themeOf(ds: TwDesignSystem): ThemeEntryRecord[] {
    const known = THEME_OPTION_BITS.reduce((all, [bit]) => all | bit, 0)
    const entries: ThemeEntryRecord[] = []
    for (const [key, entry] of ds.theme.entries()) {
        const bits = entry.options & ~THEME_USED_BIT
        if ((bits & ~known) !== 0)
            throw new IncompleteEvidenceError(
                `theme entry ${key} has unknown option bits ${bits & ~known}`
            )
        const options = THEME_OPTION_BITS.filter(
            ([bit]) => (bits & bit) !== 0
        ).map(([, option]) => option)
        entries.push({ key, value: String(entry.value), options })
    }
    return entries
}

/** The values a theme gives under `namespaces`, as Tailwind enumerates them: companions (`sm--line-height`) left out. */
export function themeValues(
    ds: TwDesignSystem,
    namespaces: readonly string[]
): string[] {
    if (namespaces.length === 0) return []
    const keys: readonly unknown[] = ds.theme.keysInNamespaces(namespaces)
    return keys.filter(
        (key): key is string => typeof key === 'string' && key !== ''
    )
}

/**
 * Per functional root, the namespaces Tailwind requests while answering `getCompletions`: Tailwind asks for each
 * suggestion group's value namespaces, then its modifier namespaces, so calls pair up in order.
 */
export function namespacesOf(
    ds: TwDesignSystem,
    only?: Iterable<string>
): RootNamespaceRecord[] {
    const calls: string[][] = []
    const restore = interpose(ds.theme, 'keysInNamespaces', (args) => {
        calls.push(namespaceList(args[0]))
    })
    try {
        const functional = new Set(ds.utilities.keys('functional'))
        const roots =
            only === undefined
                ? [...functional]
                : [...new Set(only)].filter((root) => functional.has(root))
        return roots.map((root) => {
            calls.length = 0
            const returned = ds.utilities.getCompletions(root).length
            const groups: NamespaceGroupRecord[] = []
            for (let index = 0; index < calls.length; index += 2)
                groups.push({
                    values: calls[index] ?? [],
                    modifiers: calls[index + 1] ?? [],
                })
            const paired =
                calls.length === 0 ||
                (calls.length % 2 === 0 && groups.length === returned)
            return { root, groups, paired }
        })
    } finally {
        restore()
    }
}
