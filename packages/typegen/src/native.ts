/**
 * The theme namespaces of a state as a Token Contract writes them, and the native surface (tokens-and-themes guide
 * "Token Contracts", "Native Tailwind theme primitives"; architecture §4.4). Both come from the composed state's
 * `ThemeSurface`, the record the compiler's theme pass reads too (I8). No table of namespace names is kept here.
 */
import { compareUtf8, type ThemeSurface } from '@tailwind-x/model'
import { code, docBlock, literalUnion } from './text.ts'

/**
 * The group a Token Contract writes for a theme namespace: `--color` → `color`, `--text-shadow` → `textShadow`. It is
 * the inverse of the compiler's group rule (`textShadow` → `--text-shadow`). `null` when no group maps back to the
 * namespace (`--text-2xl`), so a contract cannot name it.
 */
export function namespaceGroup(namespace: string): string | null {
    if (!namespace.startsWith('--')) return null
    const group = namespace
        .slice(2)
        .replaceAll(/-([a-z])/gu, (_all, letter: string) =>
            letter.toUpperCase()
        )
    const back = `--${group.replaceAll(/([a-z0-9])([A-Z])/gu, '$1-$2').toLowerCase()}`
    return back === namespace && /^[a-z][a-zA-Z0-9]*$/u.test(group)
        ? group
        : null
}

/** One namespace a contract may name: its group, its record in the surface. */
export interface SurfaceGroup {
    readonly group: string
    readonly namespace: ThemeSurface['namespaces'][number]
}

/** The surface's namespaces a contract can name, by group in UTF-8 order. */
export function surfaceGroups(surface: ThemeSurface): readonly SurfaceGroup[] {
    const groups: SurfaceGroup[] = []
    for (const namespace of surface.namespaces) {
        const group = namespaceGroup(namespace.namespace)
        if (group !== null) groups.push({ group, namespace })
    }
    return groups.sort((left, right) => compareUtf8(left.group, right.group))
}

/**
 * The names `t.native.<group>(name)` takes: each runtime namespace's `@theme default` keys without the namespace. A key
 * that belongs to a longer namespace of the surface is that namespace's (`--text-shadow-xs` is a text shadow, not a
 * `--text` name `shadow-xs`; `--font-weight-bold` is not a font family), and a companion (`--text-xs--line-height`) is
 * never a name of its own. A namespace without names has no property: `animate`, `breakpoint` and `container` are not
 * runtime, so they have none either (TX1267).
 */
export function nativeNames(
    surface: ThemeSurface
): ReadonlyMap<string, readonly string[]> {
    const namespaces = surface.namespaces
        .map((entry) => entry.namespace)
        .sort((left, right) => right.length - left.length)
    const owner = (key: string): string | null =>
        namespaces.find((namespace) => key.startsWith(`${namespace}-`)) ?? null
    const byNamespace = new Map<string, string[]>()
    for (const key of surface.defaults) {
        const namespace = owner(key)
        if (namespace === null) continue
        const name = key.slice(namespace.length + 1)
        if (name.length === 0 || name.includes('--')) continue
        const names = byNamespace.get(namespace) ?? []
        names.push(name)
        byNamespace.set(namespace, names)
    }
    const names = new Map<string, readonly string[]>()
    for (const { group, namespace } of surfaceGroups(surface)) {
        if (namespace.exposure !== 'runtime') continue
        const found = byNamespace.get(namespace.namespace)
        if (found !== undefined && found.length > 0)
            names.set(group, [...new Set(found)].sort(compareUtf8))
    }
    return names
}

/**
 * `GeneratedNativeSurface<Entry>`: per runtime group with default names, one call that takes a literal default name
 * and returns its `TxNativeRef` (`t.native.color("zinc-200")`).
 */
export function renderNativeSurface(
    surface: ThemeSurface,
    documentation: boolean
): string {
    const members = [...nativeNames(surface)].map(
        ([group, names]) =>
            `  readonly ${JSON.stringify(group)}: <const Name extends ${literalUnion(names)}>(name: Name) => TxNativeRef<${JSON.stringify(group)}, Name, Entry>;`
    )
    const doc = documentation
        ? `${docBlock([
              `Tailwind's own theme defaults a theme value may read by name: ${code('t.native.color("zinc-200")')}.`,
              'Only runtime namespaces with defaults have a property.',
          ])}\n`
        : ''
    return `${doc}export interface GeneratedNativeSurface<Entry extends string | ProjectEntry = string> {\n${members.join('\n')}${members.length > 0 ? '\n' : ''}}`
}
